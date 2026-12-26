<?php
// Zik : statistiques de visite anonymes et leur consultation. Seuls des totaux par jour sont gardés
// (visites, temps passé), dans stats-totaux.dat : aucune adresse IP, aucune liste des visites passées.
// Aucune adresse ici : la destination du lien de connexion et la clé viennent de contact-config.php,
// écrit au déploiement. Les fichiers stats-*.dat sont refusés par .htaccess et connus de envoyer.sh.
// Essai : node tests/Y-stats.js

ini_set('display_errors', '0');
header_remove('X-Powered-By');
date_default_timezone_set('Europe/Paris');

const ORIGINE = 'https://zik.tarkalys.com';   // origine fixe : ni l'en-tête Host ni la demande ne servent aux liens
const EXPEDITEUR = 'zik@tarkalys.com';
const CONSERVATION = '-25 months';  // les totaux plus vieux sont effacés
const ECART_MAX = 90;                // secondes comptées au plus entre deux battements
const VISITE_MAX = 43200;            // douze heures par visite
const SILENCE = 1800;                // après trente minutes sans signal, la visite est oubliée
const COURS_MAX = 5000;              // visites suivies en même temps
const PAR_IP_JOUR = 100;             // nouvelles visites par adresse et par jour
const LIEN_DUREE = 900;              // quinze minutes
const SESSION_DUREE = 7200;          // deux heures
const LIENS_HEURE = 3;               // demandes de lien par visiteur
const LIENS_JOUR = 5;
const LIENS_EN_TOUT = 20;            // par jour, tous visiteurs confondus
const COOKIE = '__Secure-zik-stats';

header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex, nofollow');

$conf = is_file(__DIR__ . '/contact-config.php') ? include __DIR__ . '/contact-config.php' : null;
$conf = is_array($conf) ? $conf : array();
$origine = isset($conf['origine']) ? $conf['origine'] : ORIGINE;
$cle = isset($conf['cle']) && is_string($conf['cle']) && strlen($conf['cle']) >= 32 ? $conf['cle'] : '';
$destinataire = isset($conf['destinataire']) && is_string($conf['destinataire'])
    && filter_var($conf['destinataire'], FILTER_VALIDATE_EMAIL) ? $conf['destinataire'] : '';
$methode = isset($_SERVER['REQUEST_METHOD']) ? $_SERVER['REQUEST_METHOD'] : '';
$ip = isset($_SERVER['REMOTE_ADDR']) && filter_var($_SERVER['REMOTE_ADDR'], FILTER_VALIDATE_IP) ? $_SERVER['REMOTE_ADDR'] : '';

function texte($source, $nom)
{
    return isset($source[$nom]) && is_string($source[$nom]) ? $source[$nom] : '';
}

/* Qui compter : l'adresse IPv4, ou le bloc /64 en IPv6. */
function visiteur($ip)
{
    $b = @inet_pton($ip);
    if ($b === false || strlen($b) !== 16 || substr($b, 0, 12) === str_repeat("\0", 10) . "\xff\xff") {
        return $ip;
    }
    return bin2hex(substr($b, 0, 8)) . '/64';
}

/* Lit un fichier JSON sous verrou, laisse $change le modifier, puis le réécrit.
   Renvoie ce que rend $change, ou null si le fichier est impossible à lire ou à écrire. */
function avec($nom, $change)
{
    $f = @fopen(__DIR__ . '/' . $nom, 'c+');
    if (!$f || !flock($f, LOCK_EX)) {
        return null;
    }
    $avant = (string) stream_get_contents($f);
    $donnees = json_decode($avant, true);
    $donnees = is_array($donnees) ? $donnees : array();
    $resultat = $change($donnees);
    $apres = json_encode($donnees);
    $ecrit = true;
    if ($apres !== $avant) {
        rewind($f);
        $ecrit = ftruncate($f, 0) && fwrite($f, $apres) === strlen($apres);
    }
    flock($f, LOCK_UN);
    fclose($f);
    return $ecrit ? $resultat : null;
}

/* jours : [jour => [visites, secondes]]. cours : [empreinte => [jour, dernier signal, compte (0 ou 1), secondes]].
   Efface les totaux de plus de 25 mois et oublie les visites silencieuses. */
function menage($d, $maintenant)
{
    $limite = date('Y-m-d', strtotime(CONSERVATION, $maintenant));
    $jours = array();
    foreach (isset($d['jours']) && is_array($d['jours']) ? $d['jours'] : array() as $jour => $g) {
        if (preg_match('/^\d{4}-\d\d-\d\d$/D', (string) $jour) && $jour > $limite
            && is_array($g) && isset($g[0], $g[1]) && is_int($g[0]) && is_int($g[1])) {
            $jours[$jour] = array($g[0], $g[1]);
        }
    }
    ksort($jours);
    $cours = array();
    foreach (isset($d['cours']) && is_array($d['cours']) ? $d['cours'] : array() as $qui => $v) {
        if (is_array($v) && isset($v[0], $v[1], $v[2], $v[3]) && is_string($v[0]) && isset($jours[$v[0]])
            && is_int($v[1]) && is_int($v[3]) && $maintenant - $v[1] < SILENCE) {
            $cours[$qui] = $v;
        }
    }
    return array('jours' => $jours, 'cours' => $cours);
}

/* Anti-abus, à part des totaux : un compteur de nouvelles visites par empreinte d'adresse, sans heure,
   trié, et jeté dès qu'on change de jour. L'empreinte change chaque jour. */
function permis($ip, $cle, $jour)
{
    return avec('stats-debit.dat', function (&$d) use ($ip, $cle, $jour) {
        if (!isset($d['jour'], $d['n']) || $d['jour'] !== $jour || !is_array($d['n'])) {
            $d = array('jour' => $jour, 'n' => array());
        }
        $qui = substr(hash_hmac('sha256', $jour . '|' . visiteur($ip), $cle), 0, 24);
        $n = isset($d['n'][$qui]) ? (int) $d['n'][$qui] : 0;
        if ($n >= PAR_IP_JOUR) {
            return false;
        }
        $d['n'][$qui] = $n + 1;
        ksort($d['n']);
        return true;
    });
}

/* ---------- Battement d'une visite ---------- */
function repond($code, $ok)
{
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(array('zik' => 'stats', 'ok' => $ok));
    exit;
}

/* la page demande seulement si la mesure existe ici : rien n'est noté */
if ($methode === 'GET' && isset($_GET['etat'])) {
    repond(200, $cle !== '');
}

$action = $methode === 'POST' ? texte($_POST, 'action') : '';

if ($action === 'battre') {
    if (!isset($_SERVER['HTTP_ORIGIN']) || $_SERVER['HTTP_ORIGIN'] !== $origine) {
        repond(403, false);
    }
    $id = texte($_POST, 'id');
    if ($cle === '' || $ip === '' || !preg_match('/^[0-9a-f]{32}$/D', $id)) {
        repond(400, false);
    }
    $qui = substr(hash_hmac('sha256', $id, $cle), 0, 24);
    $fin = texte($_POST, 'fin') === '1';
    $ok = avec('stats-totaux.dat', function (&$d) use ($qui, $fin, $ip, $cle) {
        $maintenant = time();
        $d = menage($d, $maintenant);
        if (isset($d['cours'][$qui])) {
            list($jour, $dernier, $compte, $secondes) = $d['cours'][$qui];
            $ecart = $maintenant - $dernier;
            /* le temps est compté ici, jamais annoncé par la page ; un long silence ne compte pas */
            if ($compte === 1 && $ecart > 0 && $ecart <= ECART_MAX) {
                $plus = min($ecart, VISITE_MAX - $secondes);
                $secondes += $plus;
                $d['jours'][$jour][1] += $plus;
            }
            $d['cours'][$qui] = array($jour, $maintenant, $fin ? 0 : 1, $secondes);
            return true;
        }
        if ($fin) {
            return true;
        }
        $jour = date('Y-m-d', $maintenant);
        if (count($d['cours']) >= COURS_MAX || permis($ip, $cle, $jour) !== true) {
            return false;
        }
        if (!isset($d['jours'][$jour])) {
            $d['jours'][$jour] = array(0, 0);
        }
        $d['jours'][$jour][0]++;
        $d['cours'][$qui] = array($jour, $maintenant, 1, 0);
        return true;
    });
    repond($ok === null ? 503 : ($ok ? 200 : 429), $ok === true);
}

/* ---------- Consultation ---------- */
function e($t)
{
    return htmlspecialchars((string) $t, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function empreinte($secret)
{
    return hash('sha256', $secret);
}

/* État des accès : demandes récentes, liens en attente, sessions ouvertes (empreintes seulement). */
function acces($change)
{
    return avec('stats-acces.dat', function (&$d) use ($change) {
        $maintenant = time();
        foreach (array('debit' => -86400, 'liens' => 0, 'sessions' => 0) as $nom => $seuil) {
            $garde = array();
            foreach (isset($d[$nom]) && is_array($d[$nom]) ? $d[$nom] : array() as $x) {
                if (is_array($x) && isset($x[0], $x[1]) && is_string($x[0]) && is_int($x[1]) && $x[1] - $maintenant > $seuil) {
                    $garde[] = $x;
                }
            }
            $d[$nom] = $garde;
        }
        return $change($d, $maintenant);
    });
}

function duree($s)
{
    $h = intdiv($s, 3600);
    $m = intdiv($s % 3600, 60);
    return $h ? sprintf('%d h %02d', $h, $m) : ($m ? sprintf('%d min %02d', $m, $s % 60) : $s . ' s');
}

function page($corps, $code = 200)
{
    http_response_code($code);
    header('Content-Type: text/html; charset=utf-8');
    echo '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow">'
        . '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Zik : visites</title><style>'
        . 'body{font:14px/1.5 system-ui,sans-serif;max-width:760px;margin:24px auto;padding:0 16px;color:#1c1b1a;background:#fbfaf8}'
        . 'h1{font-size:20px}h2{font-size:15px;margin-top:28px}table{border-collapse:collapse;width:100%}'
        . 'th,td{text-align:left;padding:3px 8px 3px 0;border-bottom:1px solid #ddd8d0;overflow-wrap:anywhere}'
        . 'button{font:inherit;padding:5px 12px;border:1px solid #8a857d;border-radius:2px;background:#fff;cursor:pointer}'
        . 'form{display:inline}a{color:inherit}'
        . '</style></head><body><h1>Zik : visites</h1>' . $corps . '</body></html>';
    exit;
}

function formulaire($action, $bouton, $champs = array())
{
    $h = '<form method="post" action="stats.php"><input type="hidden" name="action" value="' . e($action) . '">';
    foreach ($champs as $nom => $valeur) {
        $h .= '<input type="hidden" name="' . e($nom) . '" value="' . e($valeur) . '">';
    }
    return $h . '<button type="submit">' . e($bouton) . '</button></form>';
}

function retour()
{
    header('Location: stats.php', true, 303);
    exit;
}

function cookie($valeur, $expire)
{
    $chemin = isset($_SERVER['SCRIPT_NAME']) ? $_SERVER['SCRIPT_NAME'] : '/stats.php';
    setcookie(COOKIE, $valeur, array('expires' => $expire, 'path' => $chemin, 'secure' => true, 'httponly' => true, 'samesite' => 'Strict'));
}

if ($methode !== 'GET' && $methode !== 'POST' && $methode !== 'HEAD') {
    header('Allow: GET, POST');
    page('<p>Méthode refusée.</p>', 405);
}
if ($cle === '') {
    page('<p>La consultation n’est pas configurée.</p>', 503);
}
if ($methode === 'POST' && (!isset($_SERVER['HTTP_ORIGIN']) || $_SERVER['HTTP_ORIGIN'] !== $origine)) {
    page('<p>Demande refusée : elle ne vient pas du site.</p>', 403);
}

/* 1. Demande d'un lien : la page dit ce qui s'est passé, sans jamais montrer l'adresse ni un nom de fichier. */

/* Instant où la limite laisse repasser une demande (0 : elle n'est pas atteinte). */
function libre($instants, $limite, $duree)
{
    sort($instants);
    return count($instants) >= $limite ? $instants[count($instants) - $limite] + $duree : 0;
}

function reponse_lien($texte, $code = 200)
{
    page('<p>' . e($texte) . '</p><p><a href="stats.php">Retour</a></p>', $code);
}

if ($action === 'lien') {
    $jeton = bin2hex(random_bytes(32));
    $qui = hash_hmac('sha256', visiteur($ip), $cle);
    /* true : permis ; un instant : limite atteinte jusque-là ; null : fichier impossible à écrire */
    $permis = $destinataire === '' ? null : acces(function (&$d, $maintenant) use ($qui, $jeton) {
        $tous = array();
        $siens = array();
        foreach ($d['debit'] as $x) {
            $tous[] = $x[1];
            if ($x[0] === $qui) {
                $siens[] = $x[1];
            }
        }
        $heure = array_filter($siens, function ($t) use ($maintenant) {
            return $maintenant - $t < 3600;
        });
        $quand = max(libre($heure, LIENS_HEURE, 3600), libre($siens, LIENS_JOUR, 86400), libre($tous, LIENS_EN_TOUT, 86400));
        if ($quand) {
            return $quand;
        }
        $d['debit'][] = array($qui, $maintenant);
        $d['liens'][] = array(empreinte($jeton), $maintenant + LIEN_DUREE);
        return true;
    });
    if (is_int($permis)) {
        $quand = (int) ceil($permis / 60) * 60;
        reponse_lien('La limite de demandes de lien est atteinte : rien n’est parti. Réessayez '
            . (date('Y-m-d', $quand) === date('Y-m-d') ? '' : 'demain ') . 'vers ' . date('H \h i', $quand) . ' (heure de Paris).', 429);
    }
    if ($permis !== true) {
        reponse_lien('L’envoi du lien n’est pas configuré, ou le serveur ne peut pas écrire ce qu’il lui faut : rien n’est parti.', 503);
    }
    $entetes = implode("\r\n", array(
        'From: Zik <' . EXPEDITEUR . '>',
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
    ));
    $corps = "Pour voir les visites de Zik, ouvrez ce lien dans les quinze minutes. Il ne sert qu'une fois.\n\n"
        . $origine . '/stats.php?jeton=' . $jeton . "\n\nSi vous n'avez rien demandé, ignorez ce message.\n";
    if (@mail($destinataire, 'Lien de connexion aux visites de Zik', chunk_split(base64_encode($corps)), $entetes, '-f' . EXPEDITEUR) !== true) {
        /* le jeton ne sert à rien ; la demande, elle, reste comptée */
        acces(function (&$d) use ($jeton) {
            $d['liens'] = array_values(array_filter($d['liens'], function ($x) use ($jeton) {
                return $x[0] !== empreinte($jeton);
            }));
            return true;
        });
        reponse_lien('Le serveur a refusé l’envoi : aucun message n’est parti. Réessayez plus tard.', 502);
    }
    reponse_lien('Le serveur a accepté le message à ' . date('H \h i') . ' (heure de Paris). Le lien est valable 15 minutes et ne sert qu’une fois. '
        . 'Regardez aussi les indésirables : l’arrivée peut prendre quelques minutes, et seul le dernier serveur de messagerie décide de la suite.');
}

/* 2. Le lien ouvre une page ; seul son bouton consomme le jeton (une messagerie qui visite le lien ne l'use pas). */
if ($action === 'entrer') {
    $jeton = texte($_POST, 'jeton');
    $session = bin2hex(random_bytes(32));
    $ouvert = acces(function (&$d, $maintenant) use ($jeton, $session) {
        foreach ($d['liens'] as $i => $x) {
            if (hash_equals($x[0], empreinte($jeton))) {
                array_splice($d['liens'], $i, 1);
                $d['sessions'][] = array(empreinte($session), $maintenant + SESSION_DUREE);
                return true;
            }
        }
        return false;
    });
    if ($ouvert === true) {
        cookie($session, time() + SESSION_DUREE);
        retour();
    }
    page('<p>Ce lien a expiré ou a déjà servi.</p><p><a href="stats.php">Demander un autre lien</a></p>', 403);
}
if ($methode !== 'POST' && texte($_GET, 'jeton') !== '') {
    page('<p>Confirmez pour ouvrir les visites.</p>' . formulaire('entrer', 'Me connecter', array('jeton' => texte($_GET, 'jeton'))));
}

$session = texte($_COOKIE, COOKIE);
$entre = $session !== '' && acces(function (&$d) use ($session) {
    foreach ($d['sessions'] as $x) {
        if (hash_equals($x[0], empreinte($session))) {
            return true;
        }
    }
    return false;
}) === true;

if (!$entre) {
    page('<p>Accès réservé à l’éditeur du site.</p>' . formulaire('lien', 'Recevoir un lien'), $methode === 'POST' ? 403 : 200);
}

if ($action === 'sortir') {
    acces(function (&$d) use ($session) {
        $d['sessions'] = array_values(array_filter($d['sessions'], function ($x) use ($session) {
            return $x[0] !== empreinte($session);
        }));
        return true;
    });
    cookie('', 1);
    retour();
}

$jours = avec('stats-totaux.dat', function (&$d) {
    $d = menage($d, time());
    return $d['jours'];
});
if ($jours === null) {
    page('<p>Le fichier des totaux ne peut pas être lu.</p>', 503);
}
$jours = array_reverse($jours, true);

if (isset($_GET['csv'])) {
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="visites-zik.csv"');
    echo "\xEF\xBB\xBF" . "date;visites;secondes;moyenne\r\n";
    foreach ($jours as $jour => $g) {
        echo implode(';', array($jour, $g[0], $g[1], $g[0] ? intdiv($g[1], $g[0]) : 0)) . "\r\n";
    }
    exit;
}

$n = 0;
$total = 0;
$lignes = '';
foreach ($jours as $jour => $g) {
    $n += $g[0];
    $total += $g[1];
    $lignes .= '<tr><td>' . e(date('d/m/Y', strtotime($jour))) . '</td><td>' . $g[0] . '</td><td>' . e(duree($g[1]))
        . '</td><td>' . e(duree($g[0] ? intdiv($g[1], $g[0]) : 0)) . '</td></tr>';
}
page('<p>' . formulaire('sortir', 'Se déconnecter') . ' <a href="stats.php?csv=1">Exporter en CSV</a></p>'
    . '<p>Visites : ' . $n . '. Temps total : ' . e(duree($total))
    . '. Moyenne par visite : ' . e(duree($n ? intdiv($total, $n) : 0)) . '. Totaux anonymes, 25 mois au plus.</p>'
    . '<h2>Par jour</h2><table><tr><th>Jour</th><th>Visites</th><th>Temps</th><th>Moyenne</th></tr>' . $lignes . '</table>');
