// Casque simulé (IWER, l'émulateur WebXR de Meta) pour tester le vrai chemin
// WebXR sans casque : session, deux yeux, pose de la tête.
//
// Il ne s'installe que si on le demande (?emulate) ou, en développement, quand
// aucun casque n'est disponible. En production sans casque, on préfère afficher
// « VR NOT SUPPORTED » : chez l'ami, un émulateur silencieux masquerait un vrai
// problème de configuration SteamVR / OpenXR.

export async function maybeInstallEmulator(forced: boolean): Promise<boolean> {
  if (!forced) {
    if (!import.meta.env.DEV) return false;
    const native = await navigator.xr?.isSessionSupported('immersive-vr').catch(() => false);
    if (native) return false;
  }

  const [{ XRDevice, metaQuest3 }, { DevUI }] = await Promise.all([
    import('iwer'),
    import('@iwer/devui'),
  ]);

  // Préréglage Quest 3 : stéréo réelle, champ de vision proche de celui du Frame.
  const device = new XRDevice(metaQuest3);
  device.installRuntime({ forceInstall: true });
  // installDevUI (et pas `new DevUI`) : c'est ce qui accroche l'interface de
  // contrôle à la page pendant la session simulée.
  device.installDevUI(DevUI);
  // Après installDevUI, qui remet l'écart entre les yeux à zéro.
  device.ipd = 0.064;
  device.stereoEnabled = true; // affiche les deux yeux côte à côte, comme dans le casque
  return true;
}
