package com.tarkalys.zikvisu;

import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.media.audiofx.Visualizer;
import android.os.SystemClock;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/**
 * Les 1024 derniers échantillons, en octets (128 = silence), comme getByteTimeDomainData sur le site.
 * Deux sources : la sortie son du téléphone (Visualizer, session 0), sinon le micro. Rien n'est gardé ni envoyé.
 */
final class Son {
    static final int TAILLE = 1024;
    private static final long MUET_MAX = 4000;

    private final AudioManager audio;
    private Visualizer visualizer;
    private AudioRecord micro;
    private Thread lecture;
    private volatile boolean actif;
    private final byte[] tampon = new byte[TAILLE];
    private final byte[] duMicro = new byte[TAILLE];
    private float gain = 4f;
    private long muetDepuis;
    private boolean choisi;     // source choisie à la main : pas de bascule automatique

    Son(AudioManager audio) {
        this.audio = audio;
        Arrays.fill(duMicro, (byte) 128);
    }

    /** "telephone", "micro" ou "aucune". voulue : null pour le choix automatique. */
    synchronized String demarrer(String voulue) {
        arreter();
        choisi = voulue != null;
        muetDepuis = 0;
        if (!"micro".equals(voulue) && ouvrirSortie()) return "telephone";
        return ouvrirMicro() ? "micro" : "aucune";
    }

    synchronized String source() {
        return visualizer != null ? "telephone" : micro != null ? "micro" : "aucune";
    }

    private boolean ouvrirSortie() {
        Visualizer v = null;
        try {
            v = new Visualizer(0);
            v.setEnabled(false);
            int[] bornes = Visualizer.getCaptureSizeRange();
            v.setCaptureSize(Math.max(bornes[0], Math.min(TAILLE, bornes[1])));
            v.setScalingMode(Visualizer.SCALING_MODE_NORMALIZED);
            v.setEnabled(true);
            visualizer = v;
            return true;
        } catch (RuntimeException e) {
            if (v != null) v.release();
            return false;
        }
    }

    private boolean ouvrirMicro() {
        final int taux = 44100;
        AudioRecord r = null;
        try {
            int min = AudioRecord.getMinBufferSize(taux, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            r = new AudioRecord(MediaRecorder.AudioSource.MIC, taux, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT, Math.max(min, TAILLE * 4));
            if (r.getState() != AudioRecord.STATE_INITIALIZED) { r.release(); return false; }
            r.startRecording();
        } catch (RuntimeException e) {
            if (r != null) r.release();
            return false;
        }
        micro = r;
        actif = true;
        final AudioRecord rec = r;
        lecture = new Thread(() -> {
            short[] bloc = new short[TAILLE / 2];
            while (actif) {
                int n = rec.read(bloc, 0, bloc.length);
                if (n <= 0) break;
                int crete = 0;
                for (int i = 0; i < n; i++) crete = Math.max(crete, Math.abs(bloc[i]));
                // le micro entend peu : on relève le niveau, lentement, sans gonfler le silence d'une pièce
                float vise = Math.min(12f, 26000f / Math.max(crete, 1));
                gain += (vise - gain) * (vise < gain ? 0.5f : 0.02f);
                synchronized (duMicro) {
                    System.arraycopy(duMicro, n, duMicro, 0, TAILLE - n);
                    for (int i = 0; i < n; i++) {
                        int s = Math.round(bloc[i] * gain / 256f);
                        duMicro[TAILLE - n + i] = (byte) (128 + Math.max(-128, Math.min(127, s)));
                    }
                }
            }
        }, "micro");
        lecture.start();
        return true;
    }

    /** Une image de son : une chaîne de 1024 caractères (un octet chacun). */
    synchronized String lire() {
        Arrays.fill(tampon, (byte) 128);
        if (visualizer != null) {
            byte[] onde = new byte[visualizer.getCaptureSize()];
            if (visualizer.getWaveForm(onde) == Visualizer.SUCCESS) {
                System.arraycopy(onde, 0, tampon, 0, Math.min(onde.length, TAILLE));
            }
            surveiller();
        }
        if (micro != null) {
            synchronized (duMicro) { System.arraycopy(duMicro, 0, tampon, 0, TAILLE); }
        }
        return new String(tampon, StandardCharsets.ISO_8859_1);
    }

    /* Certains téléphones acceptent d'écouter la sortie mais ne rendent que du silence : on passe au micro. */
    private void surveiller() {
        if (choisi) return;
        boolean muet = true;
        for (byte b : tampon) if (Math.abs((b & 0xff) - 128) > 1) { muet = false; break; }
        if (!muet) { choisi = true; return; }           // la sortie marche : on la garde
        if (!audio.isMusicActive()) { muetDepuis = 0; return; }
        long t = SystemClock.elapsedRealtime();
        if (muetDepuis == 0) muetDepuis = t;
        else if (t - muetDepuis > MUET_MAX) {
            visualizer.release();
            visualizer = null;
            choisi = true;
            if (!ouvrirMicro()) ouvrirSortie();
        }
    }

    synchronized void arreter() {
        actif = false;
        if (micro != null) {
            try { micro.stop(); } catch (IllegalStateException e) { /* déjà arrêté */ }
            if (lecture != null) {
                try { lecture.join(500); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
                lecture = null;
            }
            micro.release();
            micro = null;
        }
        if (visualizer != null) {
            visualizer.release();
            visualizer = null;
        }
        Arrays.fill(duMicro, (byte) 128);
    }
}
