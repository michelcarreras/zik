#!/usr/bin/env bash
# Appelé par la mise en ligne. Les journaux du dépôt sont publics :
# aucun nom de fichier du serveur ne doit y apparaître.
set -euo pipefail

: "${FTP_SERVER:?secret FTP_SERVER absent}" "${FTP_USER:?secret FTP_USER absent}" "${LFTP_PASSWORD:?secret FTP_PASSWORD absent}"
host="${FTP_SERVER#*://}"
host="${host%%/*}"

# En SFTP, la clé du serveur n'est vérifiée que si le secret SFTP_KNOWN_HOSTS la donne (format known_hosts)
sftp="set sftp:auto-confirm yes;"
if [[ -n "${SFTP_KNOWN_HOSTS:-}" ]]; then
  known=$(mktemp)
  trap 'rm -f "$known"' EXIT
  printf '%s\n' "$SFTP_KNOWN_HOSTS" > "$known"
  sftp="set sftp:auto-confirm no; set sftp:connect-program \"ssh -a -x -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$known\";"
fi

url="$host"
# les messages d'erreur de lftp citent des fichiers du serveur : ils ne vont pas dans les journaux
ftp() {
  lftp --env-password -u "$FTP_USER" -e "set cmd:fail-exit true; set ftp:ssl-force true; set ftp:ssl-protect-data true; set ssl:verify-certificate yes; $sftp set net:max-retries 2; set net:reconnect-interval-base 5; set net:timeout 30; $1; bye" "$url" 2>/dev/null
}

# Connexion chiffrée obligatoire : FTPS, sinon SFTP. Le mot de passe ne part jamais en clair.
if ! ftp "cls -1" >/dev/null; then
  url="sftp://${host%%:*}"
  ftp "cls -1" >/dev/null || { echo "::error::Ni FTPS ni SFTP ne sont acceptés par le serveur avec ces accès. Rien n'a été envoyé."; exit 1; }
  echo "::notice::Connexion en SFTP."
  [[ -n "${SFTP_KNOWN_HOSTS:-}" ]] || echo "::warning::Secret SFTP_KNOWN_HOSTS absent : l'identité du serveur SFTP n'est pas vérifiée."
fi

fail() { echo "::error::$1"; exit 1; }

# 1. Trouver le dossier zik, sans rien écrire
here=$(ftp "pwd" | sed 's#/*$##') || fail "Connexion FTP impossible."
root=$(ftp "cls -1") || fail "Connexion FTP impossible."
if grep -Eqx '(\./)?zik/?' <<<"$root"; then
  target="zik"
elif [[ "$here" == */zik ]]; then
  target="."
else
  fail "Dossier zik introuvable à la racine de ce compte FTP. Rien n'a été envoyé."
fi

# 2. Refuser d'écrire par-dessus un autre site
listing=$(ftp "cls -1 -a $target") || fail "Lecture du dossier zik impossible. Rien n'a été envoyé."
inside=$(printf '%s' "$listing" | sed 's#^.*/\([^/]\+/\?\)$#\1#; s#/$##' | grep -vxE '\.|\.\.|' || true)
# .ovhconfig vient de l'hébergeur ; les fichiers .dat sont écrits sur le serveur par le formulaire et les statistiques
ours=$( (ls -A dist; printf '%s\n' .ovhconfig contact-config.php contact-debit.dat stats-totaux.dat stats-debit.dat stats-acces.dat) | sort -u)
foreign=$(comm -23 <(sort -u <<<"$inside") <(echo "$ours") | grep -c . || true)
echo "::notice::Dossier zik trouvé ($([[ $target == . ]] && echo 'racine du compte' || echo 'sous-dossier')), $(grep -c . <<<"$inside" || true) élément(s) présent(s), dont $foreign étranger(s) à Zik."
[[ "$foreign" == "0" ]] || fail "Le dossier zik contient des fichiers qui ne viennent pas de Zik. Rien n'a été envoyé."

# 3. Envoyer : les paquets de sons seulement s'ils ont changé de taille, le reste à chaque fois
echec="L'envoi a échoué en cours de route : relancez la mise en ligne."
ftp "mkdir -p -f $target/samples/packs" >/dev/null || fail "$echec"
ftp "mirror -R --ignore-time --parallel=2 dist/samples/packs $target/samples/packs" >/dev/null || fail "$echec"
ftp "mirror -R --transfer-all --parallel=3 --exclude-glob samples/packs/*.wav --exclude-glob samples/packs/*.mp3 dist $target" >/dev/null || fail "$echec"

# 4. Vérifier que tout est arrivé
remote=$(ftp "find $target" | sed "s#^\./##; s#^$target/##" | sed 's#^\./##') || fail "Vérification de l'envoi impossible."
missing=0
while read -r f; do grep -qxF "$f" <<<"$remote" || missing=$((missing + 1)); done < <(cd dist && find . -type f | sed 's#^\./##')
[[ "$missing" == "0" ]] || fail "$missing fichier(s) manquant(s) après l'envoi."
echo "::notice::Mise en ligne terminée : $(find dist -type f | wc -l) fichiers."
