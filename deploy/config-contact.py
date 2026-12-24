#!/usr/bin/env python3
"""Écrit la configuration du formulaire de contact : python3 deploy/config-contact.py dist/contact-config.php
L'adresse vient de la variable CONTACT_EMAIL (secret GitHub). Elle n'est jamais affichée : les journaux sont publics."""
import base64
import os
import re
import secrets
import sys
from pathlib import Path


def main():
    email = os.environ.get('CONTACT_EMAIL', '').strip()
    if not re.fullmatch(r'[^@\s<>(),;:"\\\[\]]+@[^@\s<>(),;:"\\\[\]]+\.[A-Za-z0-9-]{2,}', email):
        print('::warning::Secret CONTACT_EMAIL absent ou mal formé : le formulaire de contact répondra qu’il n’est pas configuré.')
        email = ''
    code = base64.b64encode(email.encode()).decode()
    # le fichier est toujours écrit : il remplace celui du serveur, et ne passe pas pour un fichier étranger
    Path(sys.argv[1]).write_text(
        "<?php\n// Écrit à chaque mise en ligne. Ne pas rendre lisible depuis le web.\n"
        f"return array('destinataire' => base64_decode('{code}'), 'cle' => '{secrets.token_hex(32)}');\n",
        encoding='utf-8')


if __name__ == '__main__':
    main()
