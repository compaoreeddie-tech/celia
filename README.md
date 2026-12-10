# CELIA : suivi des expressions de besoin

Application web : Gestion → Comptabilité → (accord DAF) → Gestion, avec traçabilité, import de PDF, indicateurs, codes et étiquettes d'équipement.

- **Site** : fichiers statiques (`index.html`, `shim.js`, `config.js`), hébergés sur GitHub Pages.
- **Données, comptes, PDF, temps réel** : Supabase.
- **Lecture automatique des PDF** : Gemini (Google), appelé par la fonction Supabase `lire-pdf`. La clé reste sur le serveur.

## Mise en service (une seule fois)

1. **Supabase, base de données** : ouvrez *SQL Editor* et exécutez `supabase/schema.sql`.
2. **Supabase, adresse du site** : *Authentication > URL Configuration*. Mettez l'adresse GitHub Pages dans *Site URL* et dans *Redirect URLs*.
3. **Clé Gemini** : créez une clé gratuite sur https://aistudio.google.com/apikey, puis dans Supabase *Edge Functions > Secrets* ajoutez `GEMINI_API_KEY`.
4. **Fonction de lecture des PDF** : déployez `supabase/functions/lire-pdf` (nom : `lire-pdf`, vérification JWT activée).
5. **Fonction de gestion des comptes** : déployez `supabase/functions/gerer-utilisateurs` (nom : `gerer-utilisateurs`). Elle sert à l'administrateur pour créer un compte ou redonner un mot de passe provisoire.
6. **Inscriptions fermées** : *Authentication > Sign In / Providers*, désactivez *Allow new users to sign up*. Seul l'administrateur crée les comptes.
7. **config.js** : renseignez l'URL du projet et la clé publique (*anon* ou *publishable*). Jamais la clé `service_role`.
8. **GitHub Pages** : *Settings > Pages > Deploy from a branch > main / (root)*.

Le **premier compte** (créé dans Supabase *Authentication > Users*) devient administrateur.
Ensuite, l'administrateur ajoute chaque collègue dans **Paramètres > Ajouter un utilisateur** : nom, e-mail, service, rôles. Un mot de passe provisoire est proposé ; la personne le change à sa première connexion.
Si quelqu'un oublie son mot de passe : **Paramètres > Mot de passe oublié par un collègue**.

## Limites connues
- Projet Supabase gratuit : il se met en pause après 7 jours sans aucune activité. Il suffit de le relancer depuis le tableau de bord Supabase.
- Lecture des PDF : quota gratuit de Gemini (quelques centaines de lectures par jour).
