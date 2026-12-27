package com.tarkalys.zikvisu;

import android.Manifest;
import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** La visualisation en plein écran : une page locale dessine, Java lui fournit le son. */
public class VisuActivity extends Activity {
    private static final int DEMANDE_SON = 1;
    private WebView vue;
    private Son son;
    private boolean devant;
    private String voulue;   // source choisie à la main, ou null

    @Override
    protected void onCreate(Bundle etat) {
        super.onCreate(etat);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams p = getWindow().getAttributes();
            p.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(p);
        }
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        son = new Son((AudioManager) getSystemService(Context.AUDIO_SERVICE));

        vue = new WebView(this);
        vue.setBackgroundColor(Color.BLACK);
        WebSettings reglages = vue.getSettings();
        reglages.setJavaScriptEnabled(true);
        reglages.setDomStorageEnabled(true);
        reglages.setAllowFileAccess(false);        // les fichiers de l'application restent lisibles
        reglages.setAllowContentAccess(false);
        vue.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest demande) {
                return true;                       // la page ne va nulle part
            }
        });
        vue.addJavascriptInterface(new Pont(), "Android");
        setContentView(vue);
        vue.loadUrl("file:///android_asset/visu.html");

        if (!permis()) requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, DEMANDE_SON);
    }

    private boolean permis() {
        return checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    private void demarrer() {
        if (devant && permis()) son.demarrer(voulue);
    }

    private void pleinEcran() {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c == null) return;
            c.hide(WindowInsets.Type.systemBars());
            c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean aLeFocus) {
        super.onWindowFocusChanged(aLeFocus);
        if (aLeFocus) pleinEcran();
    }

    @Override
    protected void onResume() {
        super.onResume();
        devant = true;
        vue.onResume();
        demarrer();
    }

    @Override
    protected void onPause() {
        devant = false;
        vue.onPause();
        son.arreter();          // rien ne tourne quand l'écran n'est pas devant
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        son.arreter();
        vue.destroy();
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] noms, int[] reponses) {
        if (code == DEMANDE_SON) demarrer();
    }

    private final class Pont {
        @JavascriptInterface
        public String lire() { return son.lire(); }

        @JavascriptInterface
        public String source() { return permis() ? son.source() : "refusee"; }

        @JavascriptInterface
        public void changerSource() {
            runOnUiThread(() -> {
                if (!permis()) {
                    // après deux refus Android ne redemande plus : on ouvre la fiche de l'application
                    if (shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)) {
                        requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, DEMANDE_SON);
                    } else {
                        startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                Uri.fromParts("package", getPackageName(), null)));
                    }
                    return;
                }
                voulue = "micro".equals(son.source()) ? "telephone" : "micro";
                demarrer();
            });
        }

        @JavascriptInterface
        public boolean widgetAProposer() {
            AppWidgetManager m = getSystemService(AppWidgetManager.class);
            return m != null && m.isRequestPinAppWidgetSupported()
                    && m.getAppWidgetIds(new ComponentName(VisuActivity.this, VisuWidget.class)).length == 0;
        }

        @JavascriptInterface
        public void poserWidget() {
            runOnUiThread(() -> getSystemService(AppWidgetManager.class)
                    .requestPinAppWidget(new ComponentName(VisuActivity.this, VisuWidget.class), null, null));
        }
    }
}
