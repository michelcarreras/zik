<?php
// Zik : formulaire de contact. POST seulement, réponses JSON.
// Aucune adresse ici : la destination vient de contact-config.php, écrit au déploiement.
// Essai : node tests/U-contact.js

ini_set('display_errors', '0');
header_remove('X-Powered-By');

const ORIGINE = 'https://zik.tarkalys.com';
const EXPEDITEUR = 'zik@tarkalys.com';   // adresse fixe du domaine, jamais celle du visiteur
const DELAI_MIN = 3;                     // secondes entre l'ouverture du formulaire et l'envoi
const DELAI_MAX = 86400;
const PAR_VISITEUR = 5;                  // messages par heure
const PAR_VISITEUR_JOUR = 10;            // messages par jour : un seul visiteur ne prend pas tout le quota
const EN_TOUT = 30;                      // messages par jour, tous visiteurs confondus

function repond($code, $ok, $message = '', $plus = array())
{
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo json_encode(array('zik' => 'contact', 'ok' => $ok, 'message' => $message) + $plus, JSON_UNESCAPED_UNICODE);
    exit;
}

function champ($nom)
{
    return isset($_POST[$nom]) && is_string($_POST[$nom]) ? $_POST[$nom] : '';
}

/* Qui compter : l'adresse IPv4, ou le bloc /64 en IPv6 (un abonné y change d'adresse à volonté). */
function visiteur($ip)
{
    $b = @inet_pton($ip);
    if ($b === false || strlen($b) !== 16 || substr($b, 0, 12) === str_repeat("\0", 10) . "\xff\xff") {
        return $ip;
    }
    return bin2hex(substr($b, 0, 8)) . '/64';
}

/* Compte l'envoi s'il reste de la place. L'adresse IP n'est jamais écrite : seulement une empreinte
   qui dépend de la clé secrète, oubliée après un jour. Renvoie true, false (trop) ou null (fichier impossible). */
function compter($fichier, $cle)
{
    $f = @fopen($fichier, 'c+');
    if (!$f || !flock($f, LOCK_EX)) {
        return null;
    }
    $maintenant = time();
    $qui = hash_hmac('sha256', visiteur(isset($_SERVER['REMOTE_ADDR']) ? $_SERVER['REMOTE_ADDR'] : ''), $cle);
    $liste = json_decode((string) stream_get_contents($f), true);
    $garde = array();
    $miens = 0;
    $miensJour = 0;
    foreach (is_array($liste) ? $liste : array() as $e) {
        if (is_array($e) && isset($e[0], $e[1]) && is_string($e[0]) && is_int($e[1]) && $maintenant - $e[1] < 86400) {
            $garde[] = $e;
            if ($e[0] === $qui) {
                $miensJour++;
                $miens += $maintenant - $e[1] < 3600 ? 1 : 0;
            }
        }
    }
    $libre = $miens < PAR_VISITEUR && $miensJour < PAR_VISITEUR_JOUR && count($garde) < EN_TOUT;
    if ($libre) {
        $garde[] = array($qui, $maintenant);
    }
    rewind($f);
    $texte = json_encode($garde);
    $ecrit = ftruncate($f, 0) && fwrite($f, $texte) === strlen($texte);
    flock($f, LOCK_UN);
    fclose($f);
    return $ecrit ? $libre : null;
}

if (!isset($_SERVER['REQUEST_METHOD']) || $_SERVER['REQUEST_METHOD'] !== 'POST') {
    header('Allow: POST');
    repond(405, false, 'Méthode refusée.');
}

$conf = is_file(__DIR__ . '/contact-config.php') ? include __DIR__ . '/contact-config.php' : null;
$conf = is_array($conf) ? $conf : array();
$origine = isset($conf['origine']) ? $conf['origine'] : ORIGINE;
if (!isset($_SERVER['HTTP_ORIGIN']) || $_SERVER['HTTP_ORIGIN'] !== $origine) {
    repond(403, false, 'Demande refusée : elle ne vient pas du site.');
}
$destinataire = isset($conf['destinataire']) ? $conf['destinataire'] : '';
$cle = isset($conf['cle']) ? $conf['cle'] : '';
if (!is_string($destinataire) || !filter_var($destinataire, FILTER_VALIDATE_EMAIL) || !is_string($cle) || strlen($cle) < 32) {
    repond(503, false, 'Le formulaire n’est pas configuré pour le moment : votre message ne peut pas partir.');
}
if ((int) (isset($_SERVER['CONTENT_LENGTH']) ? $_SERVER['CONTENT_LENGTH'] : 0) > 65536) {
    repond(413, false, 'Message trop long.');
}

/* À l'ouverture du formulaire : un jeton daté et signé, qui prouve le temps passé avant l'envoi. */
if (champ('action') === 'ouvrir') {
    $t = (string) time();
    repond(200, true, '', array('jeton' => $t . '.' . hash_hmac('sha256', 'jeton' . $t, $cle)));
}

if (champ('site_web') !== '') {          // champ piège, invisible pour une personne
    repond(400, false, 'Message refusé : il ressemble à un envoi automatique.');
}
$jeton = explode('.', champ('jeton'));
if (count($jeton) !== 2 || !ctype_digit($jeton[0]) || !hash_equals(hash_hmac('sha256', 'jeton' . $jeton[0], $cle), $jeton[1])
    || time() - (int) $jeton[0] > DELAI_MAX) {
    repond(400, false, 'Le formulaire a expiré : fermez la fenêtre et rouvrez-la. Votre texte est gardé.');
}
if (time() - (int) $jeton[0] < DELAI_MIN) {
    repond(429, false, 'C’est allé très vite : attendez quelques secondes, puis renvoyez.');
}

$nom = champ('nom');
$email = champ('email');
$message = champ('message');
/* les retours à la ligne sont refusés avant tout nettoyage : aucune injection d'en-têtes */
if (preg_match('/[\x00-\x1f\x7f]/', $nom . $email)) {
    repond(400, false, 'Le nom et l’adresse tiennent sur une seule ligne.');
}
$nom = trim($nom);
$email = trim($email);
$message = trim(str_replace(array("\r\n", "\r", "\0"), array("\n", "\n", ''), $message));
if (!mb_check_encoding($nom . $email . $message, 'UTF-8')) {
    repond(400, false, 'Texte illisible.');
}
if ($nom === '' || mb_strlen($nom, 'UTF-8') > 80) {
    repond(400, false, 'Indiquez votre nom (80 caractères au plus).');
}
if (strlen($email) > 254 || preg_match('/[\s<>(),;:"\\\\\[\]]/', $email) || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
    repond(400, false, 'Cette adresse e-mail ne semble pas valable.');
}
if ($message === '' || mb_strlen($message, 'UTF-8') > 5000) {
    repond(400, false, 'Écrivez votre message (5000 caractères au plus).');
}

$libre = compter(__DIR__ . '/contact-debit.dat', $cle);
if ($libre === null) {
    repond(503, false, 'L’envoi est impossible pour le moment : votre message n’est pas parti. Réessayez plus tard.');
}
if (!$libre) {
    repond(429, false, 'Trop de messages en peu de temps : le vôtre n’est pas parti. Réessayez plus tard.');
}

$entetes = implode("\r\n", array(
    'From: Zik <' . EXPEDITEUR . '>',
    'Reply-To: ' . $email,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
));
$corps = chunk_split(base64_encode("Nom : $nom\nAdresse : $email\n\n$message\n"));
if (!@mail($destinataire, 'Message depuis Zik', $corps, $entetes, '-f' . EXPEDITEUR)) {
    repond(502, false, 'L’envoi a échoué : votre message n’est pas parti. Réessayez plus tard.');
}
repond(200, true, 'Message envoyé.');
