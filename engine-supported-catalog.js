/* JAYN GMG FishDex bridge — metadata loader + guarded export readiness. */
(async function(){
  const status=document.getElementById("jgCatalogStatus");
  const say=(message)=>{if(status)status.textContent=message;};
  const fieldLabels={hair:"RAMBUT",top:"BAJU",bottom:"CELANA",shoes:"SEPATU",mask:"MASKER",face:"MAKEUP",action:"AKSI",standing:"POSE",tattoo:"TATO"};
  const fieldOrder=["top","bottom","mask","face","action","shoes","hair","standing","tattoo"];
  const knownChars=["alok","dimitri","kapella"];
  const dataUrl=new URL("./assets/fishdex/fishdex-catalog.json",document.baseURI).href;
  function safeIcon(value){
    if(typeof value!=="string"||!value.trim())return "";
    try{const u=new URL(value,document.baseURI);return (u.protocol==="https:"||u.protocol==="http:"||u.protocol==="data:")?u.href:"";}catch{return "";}
  }
  function makeFallback(field){
    const txt=(fieldLabels[field]||"JG").slice(0,12);
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#4a3c71"/><stop offset="1" stop-color="#123e4a"/></linearGradient></defs><rect width="256" height="256" rx="28" fill="url(#g)"/><path d="M30 30h196v196H30z" fill="none" stroke="#a9caff" stroke-opacity=".35" stroke-width="5"/><text x="128" y="119" fill="#eef4ff" font-size="28" font-family="Arial" font-weight="700" text-anchor="middle">JAYN</text><text x="128" y="158" fill="#9cefe3" font-size="20" font-family="Arial" font-weight="700" text-anchor="middle">${txt}</text></svg>`;
    return "data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg);
  }
  function addImage(url,field){
    const safe=safeIcon(url);
    if(safe){const old=D.imgs.indexOf(safe);if(old>=0)return old;const index=D.imgs.length;D.imgs.push(safe);return index;}
    const key="__jgFishDexFallback_"+field;
    if(!window[key])window[key]=makeFallback(field);
    const old=D.imgs.indexOf(window[key]);if(old>=0)return old;const index=D.imgs.length;D.imgs.push(window[key]);return index;
  }
  function groupFor(character,field){
    D[character]=D[character]||[];
    let group=D[character].find(g=>g.k===field);
    if(!group){group={k:field,l:fieldLabels[field]||field.toUpperCase(),items:[]};D[character].push(group);}
    return group;
  }
  function addMetadataRows(payload){
    const added={alok:0,dimitri:0,kapella:0};
    const byChar={alok:0,dimitri:0,kapella:0};
    for(const row of (payload.items||[])){
      const character=String(row.character||"").toLowerCase(),field=String(row.field||"").toLowerCase();
      if(!knownChars.includes(character)||!fieldLabels[field]||!row.id)continue;
      byChar[character]=(byChar[character]||0)+1;
      const group=groupFor(character,field),id=String(row.id);
      const existing=group.items.find(item=>String(item.id)===id);
      if(existing){
        existing.fishdex=true;
        if(existing.gameId==null&&row.gameId!=null)existing.gameId=row.gameId;
        continue;
      }
      group.items.push({
        id,
        n:String(row.name||row.id),
        i:addImage(row.icon,field),
        v:[false,false],
        fishdex:true,
        catalogOnly:true,
        gameId:row.gameId==null?null:row.gameId,
        isNew:!!row.isNew,
        isDefault:!!row.isDefault
      });
      added[character]++;
    }
    for(const character of knownChars){
      D[character]=(D[character]||[]).sort((a,b)=>fieldOrder.indexOf(a.k)-fieldOrder.indexOf(b.k));
      D[character].forEach(g=>g.items.sort((a,b)=>String(a.n||a.id).localeCompare(String(b.n||b.id))));
    }
    window.__JG_FISHDEx_DATA__=payload;
    window.__JG_FISHDEx_STATS__={sourceCounts:byChar,addedCounts:added,packs:(payload.packs||[]).length};
    return {added,counts:byChar};
  }
  function hasPatch(item,version,assets){
    if(!item)return false;
    if(item.default===true||item.isDefault===true)return true;
    const key=(item.motionPatchByVersion&&item.motionPatchByVersion[version]) ||
              (item.patchByVersion&&item.patchByVersion[version]);
    if(!key)return false;
    const patches=assets?.mixEngine?.patches||{};
    const donor=assets?.mixEngine?.donorPatches||{};
    return !!(patches[key]||donor[key]);
  }
  function attachEngineSupport(assets){
    if(!assets||assets.characterId!=="alok"||!assets.itemCatalog||!assets.mixEngine)return {ready:0,checked:0};
    const versions=["android-normal","android-max"],fields=["hair","top","bottom","shoes","mask","face","action"];
    let ready=0,checked=0;
    const engineByField={};
    for(const field of fields){
      const rows=Array.isArray(assets.itemCatalog[field])?assets.itemCatalog[field]:[];
      engineByField[field]=new Map(rows.filter(x=>x&&x.id!=null).map(x=>[String(x.id),x]));
      const group=groupFor("alok",field);
      // Preserve original visible items; update only exact IDs with real patch records.
      for(const [id,engineItem] of engineByField[field]){
        checked++;
        const supported=versions.map(version=>hasPatch(engineItem,version,assets));
        const index=group.items.findIndex(x=>String(x.id)===id);
        if(index>=0){
          const current=group.items[index];
          if(current.fishdex){
            current.v=[!!current.v?.[0]||supported[0],!!current.v?.[1]||supported[1]];
            current.catalogOnly=!current.v.some(Boolean);
          }else if(!current.v?.some(Boolean)){current.v=supported;current.catalogOnly=!supported.some(Boolean);}
          if(supported.some(Boolean))ready++;
          continue;
        }
        if(!supported.some(Boolean))continue;
        const icon=engineItem.iconUrl||engineItem.icon||engineItem.imageUrl||engineItem.thumbnail||"";
        group.items.push({id,n:String(engineItem.name||engineItem.label||id),i:addImage(icon,field),v:supported,fishdex:false,catalogOnly:false});
        ready++;
      }
    }
    D.alok.forEach(g=>g.items.sort((a,b)=>String(a.n||a.id).localeCompare(String(b.n||b.id))));
    return {ready,checked};
  }
  function statusFor(character){
    const stats=window.__JG_FISHDEx_STATS__;
    if(!stats)return;
    const counts=stats.sourceCounts;
    if(character==="dimitri"||character==="kapella"){
      say(character.toUpperCase()+": "+(counts[character]||0).toLocaleString("id-ID")+" ITEM DARI FISHDEx. KATALOG DAN PEMILIHAN AKTIF; EKSPOR BELUM TERSEDIA KARENA MESIN/PAYLOAD KARAKTER TIDAK ADA DI SUMBER.");
      return;
    }
    const ready=window.__JG_ENGINE_READY_COUNT__;
    if(ready){
      const flagged=(D.alok||[]).reduce((sum,group)=>sum+group.items.filter(item=>item.v?.some(Boolean)).length,0);
      say("ALOK: "+(counts.alok||0).toLocaleString("id-ID")+" ITEM FISHDEx DIMUAT. "+flagged.toLocaleString("id-ID")+" ITEM DITANDAI SIAP OLEH DATA MESIN; ITEM TANPA PATCH DITAMPILKAN TERKUNCI.");
    }else say("ALOK: "+(counts.alok||0).toLocaleString("id-ID")+" ITEM FISHDEx DIMUAT. SEDANG MEMERIKSA PATCH MESIN; ITEM TANPA PATCH TETAP TERLIHAT TERKUNCI.");
  }
  try{
    say("MEMUAT FISHDEx: MENGAMBIL DAFTAR ITEM ALOK, DIMITRI, DAN KAPELLA…");
    const response=await fetch(dataUrl,{cache:"no-cache"});
    if(!response.ok)throw new Error("HTTP "+response.status+" ketika memuat fishdex-catalog.json");
    const payload=await response.json();
    if(!Array.isArray(payload.items)||!payload.items.length)throw new Error("Isi katalog tidak memiliki array items.");
    const result=addMetadataRows(payload);
    // Enable Dimitri/Kapella only after their actual source rows have been added.
    document.querySelectorAll('[data-open-config="dimitri"],[data-open-config="kapella"]').forEach(button=>{button.disabled=false;});
    if(typeof prune==="function")prune();
    if(typeof render==="function")render();
    statusFor(ch);
    document.querySelectorAll('#chars button').forEach(button=>button.addEventListener('click',()=>setTimeout(()=>statusFor(ch),0)));
    // The FishDex source itself is metadata only. Wait for the Alok engine and unlock only exact IDs with patch payloads.
    if(window.alokBoot&&typeof window.alokBoot.then==="function"){
      window.alokBoot.then(assets=>{
        window.__JG_ENGINE_READY_COUNT__=attachEngineSupport(assets);
        if(typeof prune==="function")prune();
        if(typeof render==="function")render();
        statusFor(ch);
      }).catch(error=>{
        console.warn("JG Alok patch availability:",error);
        statusFor(ch);
        if(ch==="alok")say("FISHDEx BERHASIL DIMUAT. MESIN PATCH ALOK BELUM DAPAT DIBACA, JADI ITEM BARU DITAMPILKAN TERKUNCI. PERIKSA ASET WARDROBE DI REPOSITORI.");
      });
    }else{
      statusFor(ch);
      if(ch==="alok")say("FISHDEx BERHASIL DIMUAT. MESIN PATCH ALOK TIDAK TERDETEKSI; ITEM BARU TETAP TERKUNCI.");
    }
    window.__JG_FISHDEx_READY__=true;
    console.info("JAYN GMG FishDex loaded",result,window.__JG_FISHDEx_STATS__);
  }catch(error){
    console.error("JAYN GMG FishDex load failed:",error);
    say("KATALOG BARU GAGAL DIMUAT: "+String(error&&error.message||error)+". PASTIKAN assets/fishdex/fishdex-catalog.json ADA DI REPOSITORY.");
    window.__JG_FISHDEx_ERROR__=String(error&&error.message||error);
  }
})();
