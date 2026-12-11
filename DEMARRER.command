#!/bin/bash
# JARVIS - premier demarrage. Double-clic dans le Finder, ou : bash DEMARRER.command
cd "$(dirname "$0")" || exit 1
set -u

echo ""
echo "  JARVIS - installation"
echo "  ------------------------------------"

# 1. Node
if ! command -v node >/dev/null 2>&1; then
  echo "  Node.js est absent."
  echo "  Installe-le depuis https://nodejs.org (version LTS), puis relance ce fichier."
  echo ""
  read -r -p "  Entree pour fermer..."
  exit 1
fi
echo "  ok   node $(node -v)"

# 2. .env
if [ ! -f .env ]; then
  cp .env.example .env
  echo "  ok   .env cree"
else
  echo "  ok   .env existant conserve"
fi

# 3. cle API si absente
if grep -qE '^DEEPSEEK_API_KEY=sk-.{12,}' .env 2>/dev/null; then
  echo "  ok   cle DeepSeek deja presente"
else
  echo ""
  echo "  Colle ta cle DeepSeek (elle commence par sk-)."
  echo "  Tu la trouves sur https://platform.deepseek.com/api_keys"
  echo "  La saisie est invisible, c'est normal."
  printf "  Cle : "
  read -rs KEY; echo ""
  if [ -n "$KEY" ]; then
    # remplace la ligne, en preservant le reste du fichier
    awk -v k="$KEY" '
      /^DEEPSEEK_API_KEY=/ { print "DEEPSEEK_API_KEY=" k; done=1; next }
      { print }
      END { if (!done) print "DEEPSEEK_API_KEY=" k }
    ' .env > .env.tmp && mv .env.tmp .env
    chmod 600 .env
    echo "  ok   cle enregistree dans .env"
  else
    echo "  !!  aucune cle saisie : JARVIS demarrera mais ne pourra pas repondre."
  fi
fi

# 4. nom du developpeur
if grep -q '^JARVIS_USER=$' .env 2>/dev/null; then
  echo ""
  printf "  Ton prenom (signe tes commits) : "
  read -r NAME
  if [ -n "$NAME" ]; then
    awk -v n="$NAME" '
      /^JARVIS_USER=/ { print "JARVIS_USER=" n; done=1; next }
      { print }
      END { if (!done) print "JARVIS_USER=" n }
    ' .env > .env.tmp && mv .env.tmp .env
    echo "  ok   utilisateur : $NAME"
  fi
fi

# 4bis. acces GitHub
GH_OK=0
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  GH_OK=1
  echo "  ok   GitHub : connecte via gh"
fi
if [ "$GH_OK" = "0" ] && grep -qE '^GITHUB_TOKEN=.{20,}' .env 2>/dev/null; then
  GH_OK=1
  echo "  ok   GitHub : token present dans .env"
fi
if [ "$GH_OK" = "0" ]; then
  echo ""
  echo "  Acces GitHub absent : JARVIS pourra lire le code mais pas le synchroniser."
  echo "  Deux options :"
  echo "    - installer gh puis 'gh auth login'   (recommande)"
  echo "    - creer un token sur https://github.com/settings/tokens (scope: repo)"
  printf "  Coller un token maintenant (Entree pour ignorer) : "
  read -rs TOK; echo ""
  if [ -n "$TOK" ]; then
    awk -v t="$TOK" '
      /^GITHUB_TOKEN=/ { print "GITHUB_TOKEN=" t; done=1; next }
      { print }
      END { if (!done) print "GITHUB_TOKEN=" t }
    ' .env > .env.tmp && mv .env.tmp .env
    chmod 600 .env
    echo "  ok   token GitHub enregistre"
  else
    echo "  --   ignore : la synchro restera indisponible"
  fi
fi

# 5. dependances
if [ ! -d node_modules ]; then
  echo ""
  echo "  Installation des dependances (une seule fois)..."
  npm install --silent || { echo "  !! npm install a echoue"; read -r -p "  Entree..."; exit 1; }
fi
echo "  ok   dependances installees"

# 6. controle des acces
echo ""
node scripts/setup.mjs || echo "  (continue quand meme)"

# 7. lancement
echo ""
echo "  Demarrage... le navigateur va s ouvrir dans 3 secondes."
echo "  Pour arreter : Ctrl+C dans cette fenetre."
echo ""
( sleep 3; open "http://localhost:7788" ) &
exec node server/index.js
