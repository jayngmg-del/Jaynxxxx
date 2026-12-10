/* JAYN GMG FishDex catalog bridge — load after the main inline catalog/render script. */
(async function jgFishDexCatalogBridge(){
  'use strict';
  try {
    const response = await fetch(new URL('./assets/fishdex/alok-catalog-additions.json', document.baseURI), {cache:'no-store'});
    if (!response.ok) throw new Error('HTTP ' + response.status + ' saat memuat katalog Alok FishDex.');
    const payload = await response.json();
    if (!window.D && typeof D === 'undefined') throw new Error('Objek katalog D belum tersedia.');
    const groups = new Map(D.alok.map(group => [group.k, group]));
    const labels = {hair:'Rambut',top:'Baju',bottom:'Celana',shoes:'Sepatu',mask:'Masker',face:'Makeup',action:'Aksi',standing:'Pose',tattoo:'Tato'};
    let added = 0, ready = 0, catalogOnly = 0;
    for (const row of payload.items || []) {
      let group = groups.get(row.field);
      if (!group) {
        group = {k:row.field,l:labels[row.field] || row.field.toUpperCase(),items:[]};
        D.alok.push(group); groups.set(row.field, group);
      }
      if (group.items.some(item => item.id === row.id)) continue;
      const iconUrl = typeof row.iconUrl === 'string' && /^https:\/\/fishmodz\.top\//i.test(row.iconUrl)
        ? row.iconUrl : D.ci.alok;
      const iconIndex = D.imgs.push(iconUrl) - 1;
      const isReady = row.engineReady === true;
      group.items.push({
        id:row.id, n:row.name || row.id, i:iconIndex, v:[true,true],
        engineReady:isReady, fishDexCatalogOnly:!isReady,
        gameId:row.gameId, fishDexVersions:row.availableVersions || [],
        meshRef:row.meshRef || '', sourceRef:row.sourceRef || '',
        catalogSource:'FishDex'
      });
      added++;
      if (isReady) ready++; else catalogOnly++;
    }
    window.__JG_FISHDEx_ALOK_INTEGRATION__ = {
      added, ready, catalogOnly,
      alreadyInHtml:170,
      defaultsHandledByExistingEngine:(payload.defaultItems || []).length,
      totalFishDexAlok:170 + added + (payload.defaultItems || []).length
    };
    if (typeof render === 'function') render();
    console.info('JG FishDex Alok catalog loaded:', window.__JG_FISHDEx_ALOK_INTEGRATION__);
  } catch (error) {
    console.error('JG FishDex Alok catalog bridge:', error);
    if (typeof toast === 'function') toast('KATALOG TAMBAHAN FISHDEx GAGAL DIMUAT. KATALOG ASLI TETAP TERSEDIA.');
  }
  // Dimitri/Kapella catalog is prepared as data only; their exporter/preview engines are not part of the current repo.
  window.__JG_FISHDEx_CHARACTER_CATALOG_URL__ = './assets/fishdex/dimitri-kapella-catalog.json';
})();
