/* JAYN GMG — katalog tambahan yang benar-benar didukung mesin ekspor Alok.
   Tidak mengarang Dimitri/Kapella: engine bawaan halaman ini hanya memvalidasi Alok dan Ignis. */
(async function(){
  const status=document.getElementById("jgCatalogStatus");
  const say=(message)=>{ if(status) status.textContent=message; };
  try{
    if(!window.alokBoot) throw new Error("Promise mesin Alok tidak ditemukan.");
    const assets=await window.alokBoot;
    if(!assets || assets.characterId!=="alok" || !assets.itemCatalog || !assets.mixEngine || !assets.mixEngine.patches)
      throw new Error("Struktur mesin Alok tidak lengkap.");
    const fieldLabels={hair:"Rambut",top:"Baju",bottom:"Celana",shoes:"Sepatu",mask:"Topeng",face:"Wajah",action:"Aksi"};
    let added=0,checked=0;
    const iconFallback=(field)=>{
      const group=(D.alok||[]).find(g=>g.k===field);
      const first=group && group.items && group.items[0];
      return first ? first.i : 0;
    };
    for(const field of Object.keys(fieldLabels)){
      const rows=assets.itemCatalog[field];
      if(!Array.isArray(rows) || !rows.length) continue;
      let group=(D.alok||[]).find(g=>g.k===field);
      if(!group){group={k:field,l:fieldLabels[field],items:[]};D.alok.push(group);}
      const known=new Set(group.items.map(item=>String(item.id)));
      for(const item of rows){
        if(!item || !item.id) continue;
        checked++;
        const id=String(item.id);
        if(known.has(id)) continue;
        const versions=["android-normal","android-max"].map(version=>{
          if(item.default===true) return true;
          const key=(item.motionPatchByVersion&&item.motionPatchByVersion[version]) ||
                    (item.patchByVersion&&item.patchByVersion[version]);
          return !!(key && (assets.mixEngine.patches[key] || (assets.mixEngine.donorPatches&&assets.mixEngine.donorPatches[key])));
        });
        if(!versions.some(Boolean)) continue;
        const icon=item.iconUrl || item.icon || item.imageUrl || item.thumbnail || item.thumb || null;
        let imageIndex=iconFallback(field);
        if(typeof icon==="string" && /^(https?:|data:image\/)/i.test(icon)){
          imageIndex=D.imgs.length;D.imgs.push(icon);
        }
        group.items.push({id:id,n:String(item.name||item.label||item.displayName||id),i:imageIndex,v:versions});
        known.add(id);added++;
      }
    }
    if(typeof prune==="function") prune();
    if(typeof render==="function") render();
    say("MESIN ALOK DIPERIKSA: "+checked+" DATA. ITEM TAMBAHAN SIAP EKSPOR: "+added+". DIMITRI/KAPELLA BELUM TERSEDIA: MESIN EKSPOR KARAKTER BELUM ADA.");
    window.__JG_ENGINE_CATALOG_RESULT__={checked,added};
  }catch(error){
    console.error("Katalog mesin Alok:",error);
    say("KATALOG TAMBAHAN BELUM DIMUAT: "+(error&&error.message?error.message:"kesalahan tidak diketahui")+". Periksa file wardrobe-b6178fca57b6.gz dan folder aset mesin.");
    window.__JG_ENGINE_CATALOG_ERROR__=String(error&&error.message||error);
  }
})();
