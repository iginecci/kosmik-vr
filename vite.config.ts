import { defineConfig } from 'vite';

export default defineConfig({
  // Chemins relatifs : le site fonctionne aussi bien sous https://<compte>.github.io/<dépôt>/
  // que depuis un dossier quelconque.
  base: './',
  server: { host: true },
});
