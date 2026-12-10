/* JAYN GMG FishDex V5: manifest-first, category-on-demand, cached lookup. */
(async function(){
  'use strict';
  const status=document.getElementById('jgCatalogStatus');
  const say=t=>{if(status)status.textContent=t;};
  document.querySelectorAll('[data-open-config="dimitri"],[data-open-config="kapella"]').forEach(button=>{button.disabled=false;});
  const root=new URL('./assets/fishdex/',document.baseURI);
  const manifestURL=new URL('catalog-manifest.json?v=5',root);
  const labels={hair:'RAMBUT',top:'BAJU',bottom:'CELANA',shoes:'SEPATU',mask:'MASKER',face:'MAKEUP',action:'AKSI',standing:'POSE',tattoo:'TATO'};
  const fieldOrder=['top','bottom','mask','face','action','shoes','hair','standing','tattoo'];
  const characters=['alok','dimitri','kapella'];
  if(!Array.isArray(D.imgs))D.imgs=[];
  const imageIndex=new Map();
  for(let i=0;i<(D.imgs||[]).length;i++){const value=D.imgs[i];if(typeof value==='string'&&value&&!imageIndex.has(value))imageIndex.set(value,i);}
  const groupMaps=new WeakMap();
  const pending=new Map();
  const loaded=new Set();
  let manifest=null, engineAssets=null, enginePatchMaps={};

  function safeIcon(value){
    if(typeof value!=='string'||!value.trim())return '';
    try{const u=new URL(value,document.baseURI);return (u.protocol==='https:'||u.protocol==='http:'||u.protocol==='data:')?u.href:'';}catch{return '';}
  }
  function fallbackIcon(field){
    const text=(labels[field]||'JG').slice(0,12);
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#4a3c71"/><stop offset="1" stop-color="#123e4a"/></linearGradient></defs><rect width="256" height="256" rx="28" fill="url(#g)"/><path d="M30 30h196v196H30z" fill="none" stroke="#a9caff" stroke-opacity=".35" stroke-width="5"/><text x="128" y="119" fill="#eef4ff" font-size="28" font-family="Arial" font-weight="700" text-anchor="middle">JAYN</text><text x="128" y="158" fill="#9cefe3" font-size="20" font-family="Arial" font-weight="700" text-anchor="middle">${text}</text></svg>`;
    return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
  }
  function imageId(value,field){
    let url=safeIcon(value);
    if(!url)return -1;
    let index=imageIndex.get(url);
    if(index!==undefined)return index;
    index=D.imgs.length;D.imgs.push(url);imageIndex.set(url,index);return index;
  }
  function getGroup(character,field){
    D[character]=D[character]||[];
    let group=D[character].find(g=>g.k===field);
    if(!group){group={k:field,l:labels[field]||field.toUpperCase(),items:[]};D[character].push(group);}
    group.__fishdexCount=Number(group.__fishdexCount||0);
    if(!groupMaps.has(group)){
      const map=new Map();
      for(const item of group.items||[])map.set(String(item.id),item);
      groupMaps.set(group,map);
    }
    return group;
  }
  function registerManifest(m){
    for(const character of characters){
      const meta=m.characters?.[character];if(!meta)continue;
      D[character]=D[character]||[];
      for(const field of fieldOrder){
        const part=meta.fields?.[field];if(!part)continue;
        const group=getGroup(character,field);
        group.__fishdexCount=part.count||0;
        group.__fishdexLoaded=false;
      }
      D[character].sort((a,b)=>fieldOrder.indexOf(a.k)-fieldOrder.indexOf(b.k));
    }
    window.__JG_FISHDEx_STATS__={sourceCounts:Object.fromEntries(characters.map(c=>[c,m.characters?.[c]?.count||0])),loadedCategories:0,totalItems:m.totalItems||0,presets:m.presets?.count||0};
  }
  function rowToObject(tuple,field){
    if(!Array.isArray(tuple))return null;
    const [id,name,icon,gameId,rarityName,isDefault,isNew]=tuple;
    if(!id)return null;
    return {id:String(id),n:String(name||id),i:imageId(icon,field),v:[false,false],fishdex:true,catalogOnly:true,
      gameId:gameId==null?null:gameId,rarityName:String(rarityName||''),isDefault:!!isDefault,isNew:!!isNew};
  }
  function mergeField(character,field,tuples){
    const group=getGroup(character,field),map=groupMaps.get(group);
    let added=0;
    for(const tuple of tuples){
      const item=rowToObject(tuple,field);if(!item)continue;
      const key=String(item.id),old=map.get(key);
      if(old){
        old.fishdex=true;
        if(old.gameId==null&&item.gameId!=null)old.gameId=item.gameId;
        old.isNew=!!(old.isNew||item.isNew);
        continue;
      }
      map.set(key,item);group.items.push(item);added++;
    }
    const collator=mergeField.collator||(mergeField.collator=new Intl.Collator('id',{numeric:true,sensitivity:'base'}));
    group.items.sort((a,b)=>collator.compare(String(a.n||a.id),String(b.n||b.id)));
    group.__fishdexLoaded=true;
    group.__fishdexCount=group.__fishdexCount||tuples.length;
    if(character==='alok')applyEngineField(field,group,map);
    return added;
  }
  function hasPatch(item,version,assets){
    if(!item)return false;
    if(item.default===true||item.isDefault===true)return true;
    const key=(item.motionPatchByVersion&&item.motionPatchByVersion[version])||(item.patchByVersion&&item.patchByVersion[version]);
    if(!key)return false;
    const patches=assets?.mixEngine?.patches||{},donors=assets?.mixEngine?.donorPatches||{};
    return !!(patches[key]||donors[key]);
  }
  function makeEngineMaps(assets){
    if(!assets||assets.characterId!=='alok'||!assets.itemCatalog||!assets.mixEngine)return;
    engineAssets=assets;enginePatchMaps={};
    for(const field of fieldOrder){
      const rows=Array.isArray(assets.itemCatalog[field])?assets.itemCatalog[field]:[];
      enginePatchMaps[field]=new Map(rows.filter(x=>x&&x.id!=null).map(x=>[String(x.id),x]));
    }
    for(const field of fieldOrder){
      const group=getGroup('alok',field),map=groupMaps.get(group),engineMap=enginePatchMaps[field]||new Map();
      for(const [id,engineItem] of engineMap){
        const supported=['android-normal','android-max'].map(version=>hasPatch(engineItem,version,assets));
        if(!supported.some(Boolean))continue;
        let item=map.get(id);
        if(item){item.v=supported;item.catalogOnly=false;}
        else{
          item={id,n:String(engineItem.name||engineItem.label||id),i:imageId(engineItem.iconUrl||engineItem.icon||engineItem.imageUrl||engineItem.thumbnail||'',field),v:supported,fishdex:false,catalogOnly:false};
          map.set(id,item);group.items.push(item);
        }
      }
      if(!group.__fishdexLoaded){
        // The original engine-supported items can be previewed without downloading FishDex data.
        group.items.sort((a,b)=>String(a.n||a.id).localeCompare(String(b.n||b.id)));
      }
    }
    const stats=window.__JG_FISHDEx_STATS__||{};
    let ready=0,checked=0;
    for(const values of Object.values(enginePatchMaps)){for(const item of values.values()){checked++;if(['android-normal','android-max'].some(version=>hasPatch(item,version,assets)))ready++;}}
    stats.engine={ready,checked};window.__JG_FISHDEx_STATS__=stats;
    window.__JG_ENGINE_READY_COUNT__={ready,checked};
  }
  function applyEngineField(field,group,map){
    if(!engineAssets)return;
    const engineMap=enginePatchMaps[field]||new Map();
    for(const [id,engineItem] of engineMap){
      const supported=['android-normal','android-max'].map(version=>hasPatch(engineItem,version,engineAssets));
      if(!supported.some(Boolean))continue;
      let item=map.get(id);
      if(item){item.v=supported;item.catalogOnly=false;}
      else{
        item={id,n:String(engineItem.name||engineItem.label||id),i:imageId(engineItem.iconUrl||engineItem.icon||engineItem.imageUrl||engineItem.thumbnail||'',field),v:supported,fishdex:false,catalogOnly:false};
        map.set(id,item);group.items.push(item);
      }
    }
    group.items.sort((a,b)=>String(a.n||a.id).localeCompare(String(b.n||b.id)));
  }
  async function ensureCategory(character,field){
    const meta=manifest?.characters?.[character]?.fields?.[field];
    if(!meta)return;
    const key=character+'/'+field;
    if(loaded.has(key))return;
    if(pending.has(key))return pending.get(key);
    const task=(async()=>{
      say('MEMUAT '+meta.label+' '+character.toUpperCase()+' ('+meta.count.toLocaleString('id-ID')+' ITEM)…');
      const url=new URL(meta.file+'?v=5',root);
      const response=await fetch(url,{cache:'force-cache'});
      if(!response.ok)throw new Error('HTTP '+response.status+' saat memuat '+meta.file);
      const payload=await response.json();
      if(!Array.isArray(payload.items))throw new Error('Format katalog tidak valid: '+meta.file);
      const added=mergeField(character,field,payload.items);
      loaded.add(key);
      if(window.__JG_FISHDEx_STATS__)window.__JG_FISHDEx_STATS__.loadedCategories=loaded.size;
      if(typeof render==='function'&&ch===character&&openK===field)render();
      if(ch===character)updateStatus(character);
      console.info('FishDex category loaded',key,{rows:payload.items.length,added});
    })().catch(error=>{
      console.error('FishDex category failed',key,error);
      say('GAGAL MEMUAT '+meta.label+': '+(error.message||String(error))+'. PERIKSA FOLDER assets/fishdex/catalog/.');
      throw error;
    }).finally(()=>pending.delete(key));
    pending.set(key,task);
    return task;
  }
  function updateStatus(character){
    const counts=window.__JG_FISHDEx_STATS__?.sourceCounts||{};
    if(character==='dimitri'||character==='kapella'){
      say(character.toUpperCase()+': '+(counts[character]||0).toLocaleString('id-ID')+' ITEM TERSEDIA. BUKA KATEGORI UNTUK MEMUAT ITEM. EKSPOR BELUM DIDUKUNG OLEH PAYLOAD SUMBER.');
    }else if(character==='alok'){
      const engine=window.__JG_ENGINE_READY_COUNT__;
      say('ALOK: '+(counts.alok||0).toLocaleString('id-ID')+' ITEM. KATEGORI DIMUAT SAAT DIBUKA. '+(engine?engine.ready+' ITEM DENGAN PATCH TERDETEKSI.':'ITEM TANPA PATCH TETAP TERKUNCI.'));
    }
  }

  try{
    say('MENYIAPKAN KATALOG RINGAN…');
    const response=await fetch(manifestURL,{cache:'force-cache'});
    if(!response.ok)throw new Error('HTTP '+response.status+' ketika membaca catalog-manifest.json');
    manifest=await response.json();
    if(!manifest.characters)throw new Error('Manifest katalog tidak valid.');
    registerManifest(manifest);
    document.querySelectorAll('[data-open-config="dimitri"],[data-open-config="kapella"]').forEach(button=>{button.disabled=false;});
    window.__JG_FISHDEx_LOAD_CATEGORY__=ensureCategory;
    window.__JG_FISHDEx_READY__=true;
    if(typeof render==='function')render();
    updateStatus(ch);
    document.querySelectorAll('#chars button').forEach(button=>button.addEventListener('click',()=>setTimeout(()=>updateStatus(ch),0)));
    if(window.alokBoot&&typeof window.alokBoot.then==='function'){
      window.alokBoot.then(assets=>{
        makeEngineMaps(assets);
        if(typeof prune==='function')prune();
        if(typeof render==='function')render();
        updateStatus(ch);
      }).catch(error=>console.warn('Alok engine support could not be inspected:',error));
    }
    console.info('JAYN GMG FishDex manifest ready',window.__JG_FISHDEx_STATS__);
  }catch(error){
    console.error('JAYN GMG FishDex manifest failed:',error);
    say('KATALOG GAGAL DISIAPKAN: '+(error.message||String(error))+'. PERIKSA assets/fishdex/catalog-manifest.json.');
    window.__JG_FISHDEx_ERROR__=String(error.message||error);
  }
})();
