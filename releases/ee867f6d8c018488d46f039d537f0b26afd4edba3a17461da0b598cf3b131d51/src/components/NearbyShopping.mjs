import{createStoreGeolocation}from'../runtime/storeGeolocation.mjs';
import{NEARBY_RADIUS_KM,nearbyGroceryMatches}from'../intelligence/nearbyShopping.mjs';
import{createNearbyShoppingPort}from'../ports/nearbyShoppingPort.mjs';
import{SHOPPING_LANDMARKS}from'../data/shoppingLocations.mjs';

const cityCentres=new Map([
  ['москва',{label:'Москва',lat:55.7558,lon:37.6176}],
  ['санкт-петербург',{label:'Санкт-Петербург',lat:59.9343,lon:30.3351,region:'saint-petersburg'}],
  ['казань',{label:'Казань',lat:55.7961,lon:49.1064,region:'kazan'}],
  ['екатеринбург',{label:'Екатеринбург',lat:56.8389,lon:60.6057,region:'yekaterinburg'}],
  ['новосибирск',{label:'Новосибирск',lat:55.0084,lon:82.9357,region:'novosibirsk'}],
  ['нижний новгород',{label:'Нижний Новгород',lat:56.3269,lon:44.0059,region:'nizhny-novgorod'}]
]);
const addressWords=value=>value.toLowerCase().replaceAll('ё','е').match(/[\p{L}\p{N}]+/gu)??[];

export function createNearbyShopping({document=globalThis.document,port=createNearbyShoppingPort(),onChoose,onBuild,onManualMap,
  onInvalidate=()=>{},onPlaceChange=()=>{},geolocationOptions={},locationController}={}){
  const el=(tag,text)=>{const e=document.createElement(tag);if(text)e.textContent=text;return e;};
  const button=(text,fn)=>{const b=el('button',text);b.type='button';b.addEventListener('click',fn);return b;};
  const root=el('section');root.id='nearby-shopping';root.className='nearby-shopping';root.setAttribute('aria-label','Магазины рядом и выбор места покупок');
  const css=el('link');css.rel='stylesheet';css.href=new URL('./nearby-shopping.css',import.meta.url).href;document.head.append(css);
  const openButton=button('Найти магазины рядом',()=>open());openButton.setAttribute('aria-expanded','false');
  const panel=el('div');panel.hidden=true;panel.id='nearby-shopping-panel';openButton.setAttribute('aria-controls',panel.id);
  const title=el('h3','Где ищем продукты?');
  const input=el('input');input.id='nearby-address';input.type='search';input.maxLength=160;
  input.placeholder='Город, улица, дом или станция';
  const addressDraftKey='checkni.nearby.address-draft';
  const confirmedPlaceKey='checkni.nearby.confirmed-place';
  try { input.value=(document.defaultView.sessionStorage.getItem(addressDraftKey)??'').slice(0,160); } catch { /* Storage may be disabled. */ }
  function saveAddressDraft(){
    try {
      const storage=document.defaultView.sessionStorage;
      if(input.value.trim())storage.setItem(addressDraftKey,input.value);
      else storage.removeItem(addressDraftKey);
    } catch { /* Manual search remains usable without storage. */ }
  }
  input.addEventListener('input',saveAddressDraft);
  const label=el('label','Город, улица или станция');label.htmlFor=input.id;
  const consent=el('small','Введённый адрес сохраняется в этой вкладке. Геопозиция устройства сбрасывается после перезагрузки.');
  const addressButton=button('Найти адрес',()=>searchAddress());addressButton.id='nearby-address-search';
  const locate=button('Определить место',()=>{version++;geo.request();});locate.id='nearby-locate';
  const manual=button('На карте',()=>{document.dispatchEvent(new document.defaultView.CustomEvent('checkni:shop-action',{detail:{action:'address',target:'map'}}));onManualMap?.();});
  manual.setAttribute('aria-label','Выбрать точку на карте');
  const clear=button('Убрать моё место',()=>{version++;const hadPlace=Boolean(confirmedPosition);geo.clear();position=null;pointName='';candidates.replaceChildren();results.replaceChildren();clearSelection();
    if(!hadPlace)onPlaceChange({unconfirmedRemoval:true});
    input.value='';saveAddressDraft();saveConfirmedPlace(null);port.clearAddressMemory?.();
    status.textContent='Место удалено. Можно указать другое.';});
  const radius=el('select');radius.id='nearby-radius';radius.setAttribute('aria-label','Радиус поиска магазинов');
  for(const n of NEARBY_RADIUS_KM){const o=el('option',n+' км');o.value=String(n);radius.append(o);}radius.value='5';
  const radiusLabel=el('label','Радиус по прямой');radiusLabel.htmlFor=radius.id;
  const connected=el('input');connected.type='checkbox';connected.id='nearby-connected-only';connected.checked=true;
  const connectedLabel=el('label');connectedLabel.append(connected,document.createTextNode(' Только с подключённым каталогом'));
  const status=el('p');status.id='nearby-status';status.setAttribute('role','status');
  const candidates=el('div');candidates.id='nearby-address-candidates';
  const selection=el('div');selection.id='nearby-selected-store';selection.hidden=true;
  const results=el('div');results.id='nearby-results';
  const actions=el('div');actions.className='nearby-actions';actions.append(clear);
  const networks=el('div');networks.hidden=true;networks.className='nearby-network-filters';networks.setAttribute('aria-label','Фильтр сети');
  let network='all';
  for(const [id,name] of [['all','Все'],['magnit','Магнит'],['globus','Глобус'],['metro','METRO'],['perekrestok','Перекрёсток'],['pyaterochka','Пятёрочка'],['okey','О’КЕЙ']]){
    const chip=button(name,()=>{network=id;for(const b of networks.children)b.setAttribute('aria-pressed',String(b===chip));limit=5;void renderResults();});
    chip.dataset.network=id;
    chip.setAttribute('aria-pressed',String(id==='all'));networks.append(chip);
  }
  const filters=el('div');filters.className='nearby-actions nearby-result-filters';filters.append(radiusLabel,radius,connectedLabel);
  const note=el('details');const noteTitle=el('summary','Источники и статус цен');
  const noteCopy=el('p','Это датированный справочник карты, а не полный список работающих магазинов. Расстояния — по прямой. Совпадение адреса с каталогом не подтверждает свежесть цен, наличие или доставку. Геопозиция хранится только в памяти вкладки и исчезает после перезагрузки.');
  const attribution=el('a','© OpenStreetMap contributors · ODbL');attribution.href='https://www.openstreetmap.org/copyright';attribution.target='_blank';attribution.rel='noopener noreferrer';note.append(noteTitle,noteCopy,attribution);
  const mapPrivacy=el('small','При выборе места карта OpenStreetMap загружает соответствующий участок.');
  const addressRow=el('div');addressRow.className='nearby-address-row';addressRow.append(input,addressButton);
  const privacy=el('details');privacy.className='nearby-privacy';privacy.append(el('summary','Как используется адрес'),consent,mapPrivacy);
  const locationActions=el('div');locationActions.className='nearby-actions nearby-location-actions';locationActions.append(locate,manual);
  panel.append(title,label,addressRow,locationActions,status,candidates,selection,results);
  const extra=el('details');extra.className='nearby-extra';extra.append(el('summary','Настроить поиск'),filters,networks,actions,privacy,note);panel.append(extra);root.append(openButton,panel);
  let position=null,pointName='',directory=null,version=0,limit=5,chosen=null,pendingPlaceLabel=null,region=null;
  let confirmedPosition=null,confirmedLabel=null,cancellingDeviceLookup=false;
  function saveConfirmedPlace(place){
    try {
      const storage=document.defaultView.sessionStorage;
      if(place)storage.setItem(confirmedPlaceKey,JSON.stringify({...place,radius:radius.value,network,connected:connected.checked}));
      else storage.removeItem(confirmedPlaceKey);
    } catch { /* Search remains available without storage. */ }
  }
  function restoreConfirmedPlace(){
    try {
      const saved=JSON.parse(document.defaultView.sessionStorage.getItem(confirmedPlaceKey));
      if(!saved || !input.value.trim() || saved.query!==input.value || typeof saved.label!=='string'
        || !Number.isFinite(saved.lat) || !Number.isFinite(saved.lon))return;
      position={lat:saved.lat,lon:saved.lon,source:'manual'};
      pointName=saved.label;confirmedPosition=position;confirmedLabel=pointName;
      region=saved.region??null;
      if([...radius.options].some(option=>option.value===saved.radius))radius.value=saved.radius;
      if([...networks.children].some(chip=>chip.dataset.network===saved.network))network=saved.network;
      for(const chip of networks.children)chip.setAttribute('aria-pressed',String(chip.dataset.network===network));
      connected.checked=typeof saved.connected==='boolean'?saved.connected:!region;
      void renderResults();
    } catch { /* Ignore unavailable or malformed session state. */ }
  }
  function clearSelection(){chosen=null;selection.hidden=true;selection.replaceChildren();onInvalidate();}
  function open(query='',radiusKm=null){panel.hidden=false;openButton.setAttribute('aria-expanded','true');
    if(query)input.value=query.slice(0,160);
    if(Number.isInteger(radiusKm)&&radiusKm>=1&&radiusKm<=20){
      if(![...radius.options].some(o=>o.value===String(radiusKm))){const o=el('option',radiusKm+' км');o.value=String(radiusKm);radius.append(o);}
      radius.value=String(radiusKm);
    }
    if(query)status.textContent='Проверь адрес и нажми «Найти адрес». Затем выбери подходящий результат.';
    input.focus({preventScroll:true});root.scrollIntoView({block:'start'});
  }
  async function directoryData(){
    if(region)return port.regionalDirectory(region);
    if(!directory)directory=await port.directory();
    return directory;
  }
  async function renderResults(){
    const token=++version;results.replaceChildren();networks.hidden=!position;if(!position)return;const current=position;
    try {
      const saved=JSON.parse(document.defaultView.sessionStorage.getItem(confirmedPlaceKey));
      if(saved?.query===input.value)saveConfirmedPlace(saved);
    } catch { /* Rendering does not depend on storage. */ }
    status.textContent='Ищу магазины в выбранном радиусе…';
    try{
      const d=await directoryData();if(token!==version||current!==position)return;
      const rows=nearbyGroceryMatches(d.stores,position,Number(radius.value),{connectedOnly:connected.checked,regional:Boolean(region)}).filter(row=>network==='all'||row.retailerId===network);
      status.textContent=rows.length
        ? `Рядом с «${pointName||'выбранной точкой'}» — ${Math.min(rows.length,limit)} магазинов.`
        : 'Магазинов с каталогом рядом не нашлось. Уточни адрес или расширь радиус в настройках поиска.';
      for(const row of rows.slice(0,limit)){
        const card=el('article');card.className='nearby-store';
        card.append(el('strong',row.name+' · '+(row.distanceMeters<1000?Math.round(row.distanceMeters)+' м':(row.distanceMeters/1000).toFixed(1)+' км')),
          el('p',row.address??'Адрес в карте не указан'),el('small',row.catalog?'Каталог доступен':'Каталог пока недоступен'));
        if(row.catalog){
          const open=button('Открыть товары',()=>choose(row));
          open.className='nearby-open-catalog';
          card.classList.add('nearby-store-interactive');
          card.append(open);
        }
        results.append(card);
      }
      if(rows.length>limit)results.append(button('Показать ещё',()=>{limit+=5;void renderResults();}));
    }catch{if(token===version)status.textContent='Не удалось загрузить магазины. Адрес сохранился. Попробуй поискать ещё раз.';}
  }
  async function choose(row){
    const token=++version;clearSelection();status.textContent='Выбираю адрес каталога…';
    const accepted=await onChoose?.(row.catalog,row,()=>token===version);
    if(token!==version)return;
    if(accepted!==true){status.textContent='Этот адрес не удалось подключить. Корзина сохранилась; выбери другой магазин.';return;}
    chosen=row;
    status.textContent='Открываю каталог магазина…';
  }
  async function searchAddress(){
    if(addressButton.disabled)return;
    const query=input.value.trim();if(query.length<3){status.textContent='Напиши город и улицу, адрес дома или название станции.';return;}
    // An address search is a draft until the user chooses a candidate.
    if(geo.getSnapshot().status==='loading'){
      cancellingDeviceLookup=true;
      try{geo.clear();}finally{cancellingDeviceLookup=false;}
    }
    const token=++version;clearSelection();candidates.replaceChildren();results.replaceChildren();addressButton.disabled=true;
    status.textContent='Ищу адрес…';
    const [cityName,...streetParts]=query.split(',');
    const city=cityCentres.get(cityName.trim().toLowerCase().replace(/^г(?:\.\s*|\s+)/u,'').replace(/[.!]$/u,''));
    const street=streetParts.join(',').trim();
    let response;
    try{
      if(city&&!street&&!city.region){
        region=null;
        pendingPlaceLabel=city.label+' · центр (примерно)';
        addressButton.disabled=false;
        geo.setManual({lat:city.lat,lon:city.lon});
        return;
      }
      if(city&&!street){
        response={kind:'results',candidates:[{...city,label:city.label+' · центр',precision:'city'}]};
      }else if(city?.region){
        const words=addressWords(street);
        const d=await port.regionalDirectory(city.region);
        const matches=words.length?d.stores.filter(row=>{
          const tokens=new Set(addressWords(row.address));
          return words.every(word=>tokens.has(word));
        }).slice(0,5):[];
        response={kind:'results',candidates:matches.map(row=>({
          label:row.address,lat:row.lat,lon:row.lon,region:city.region,precision:'house'
        }))};
      }else {
        const normalized=addressWords(query).join(' ');
        const landmark=SHOPPING_LANDMARKS.find(point=>{
          const name=addressWords(point.name).join(' ');
          return normalized===name || normalized===name.replace(/^станция /u,'');
        });
        response=landmark
          ? {kind:'results',candidates:[{...landmark,label:landmark.name,precision:'landmark'}]}
          : await port.address(query);
      }
    }catch{response={kind:'unavailable',candidates:[]};}
    if(token!==version){addressButton.disabled=false;return;}addressButton.disabled=false;
    if(input.value.trim()!==query){status.textContent='Адрес изменён. Нажми «Найти адрес», чтобы проверить новый.';return;}
    if(response.kind==='unavailable'){status.textContent='Не удалось найти адрес сейчас. Проверь написание или выбери точку на карте.';return;}
    if(!['results','directory'].includes(response.kind)||!response.candidates.length){status.textContent=response.kind==='limited'?'Слишком много запросов. Подожди немного или выбери точку на карте.':'Не нашла такой адрес. Добавь город и номер дома или выбери точку на карте.';return;}
    status.textContent=response.kind==='directory'?'Выбери ориентир — затем покажу магазины рядом.':'Выбери подходящий адрес.';
    for(const p of response.candidates){if(!Number.isFinite(p.lat)||!Number.isFinite(p.lon)||typeof p.label!=='string'||p.label.length>500)continue;
      candidates.append(button(p.label+(p.precision==='store'?' · магазин-ориентир':p.precision==='house'?'':' · приблизительный ориентир'),()=>{region=p.region??null;if(region){connected.checked=false;network="all";for(const chip of networks.children)chip.setAttribute("aria-pressed",String(chip===networks.firstElementChild));}pendingPlaceLabel=p.label;geo.setManual({lat:p.lat,lon:p.lon});candidates.replaceChildren();}));}
    candidates.scrollIntoView({block:'center'});
  }
  const locationChanged=s=>{
    const showMapRecovery=s.status==='denied'||s.status==='error';
    if(showMapRecovery)status.after(manual);
    else if(manual.parentElement!==locationActions)locationActions.append(manual);
    version++;
    if(s.status==='loading'){status.textContent='Жду разрешение браузера на геолокацию…';return;}
    if(s.position && s.status!=='loading' && s.status!=='denied' && s.status!=='error'){
      saveConfirmedPlace(pendingPlaceLabel && s.position.source==='manual'
        ? {query:input.value,label:pendingPlaceLabel,lat:s.position.lat,lon:s.position.lon,region} : null);
      if(s.position.source==='device'){region=null;pendingPlaceLabel=null;}
      clearSelection();
      const label=pendingPlaceLabel;
      position=s.position;pointName=label??(position.source==='manual'?'Точка на карте':`Моё место · точность ≈${Math.round(position.accuracyMeters)} м`);pendingPlaceLabel=null;limit=5;
      const changed=!confirmedPosition||confirmedPosition.lat!==position.lat||confirmedPosition.lon!==position.lon||confirmedLabel!==label;
      confirmedPosition=position;confirmedLabel=label;
      if(changed)onPlaceChange();
      panel.hidden=false;openButton.setAttribute('aria-expanded','true');void renderResults();}
    else if(s.status==='idle'&&!cancellingDeviceLookup){
      position=null;pointName='';results.replaceChildren();
      if(confirmedPosition){confirmedPosition=null;confirmedLabel=null;clearSelection();onPlaceChange();}
    }
    else if(s.status!=='idle'){status.textContent=s.status==='denied'?'Не получилось определить место. Напиши адрес или выбери точку на карте.':'Место не определилось. Напиши адрес или выбери точку на карте.';}
  };
  const geo=locationController??createStoreGeolocation({...geolocationOptions,onChange:locationChanged});
  if(locationController)geo.subscribe(locationChanged);
  restoreConfirmedPlace();
  radius.addEventListener('change',()=>{clearSelection();limit=5;void renderResults();});
  connected.addEventListener('change',()=>{limit=5;void renderResults();});
  input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();void searchAddress();}});
  return{element:root,open,setPosition:p=>p?geo.setManual(p):geo.clear(),
    getChosen:()=>chosen,clear:()=>clear.click()};
}
