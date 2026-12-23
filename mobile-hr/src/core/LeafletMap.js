import React, { useRef, useEffect } from 'react';
import { WebView } from 'react-native-webview';

/**
 * Leaflet + OpenStreetMap inside a WebView. Props:
 *  - markers: [{ lat, lng, label, color, text }]   (text = initials shown in the pin)
 *  - route:   [[lat,lng], …]                        (full faint line)
 *  - trail:   [[lat,lng], …]                        (darker line already travelled)
 *  - walker:  { lat, lng, label, color }            (moving marker for replay)
 *  - fit:     true → fit all; or [lat,lng] to centre
 *  - onReady: () => void
 */
const HTML = `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<style>html,body,#m{height:100%;margin:0}.pin{display:flex;align-items:center;justify-content:center;border-radius:50%;color:#fff;font-weight:700;font-size:11px;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)}</style>
</head><body><div id="m"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
var map=L.map('m',{zoomControl:false}).setView([11.588,43.145],12);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19}).addTo(map);
var layers=[],routeLine=null,trailLine=null,walker=null,curRoute=[];
function clear(){layers.forEach(function(l){map.removeLayer(l)});layers=[];if(routeLine){map.removeLayer(routeLine);routeLine=null}if(trailLine){map.removeLayer(trailLine);trailLine=null}if(walker){map.removeLayer(walker);walker=null}}
function pin(c,t){return L.divIcon({className:'',iconSize:[30,30],iconAnchor:[15,15],html:'<div class="pin" style="width:30px;height:30px;background:'+c+'">'+(t||'')+'</div>'})}
function render(d){clear();var pts=[];curRoute=d.route||[];
 curRoute.length>1&&(routeLine=L.polyline(curRoute,{color:'#2563eb',weight:4,opacity:.9}).addTo(map));
 (d.trail||[]).length>1&&(trailLine=L.polyline(d.trail,{color:'#1d4ed8',weight:5}).addTo(map));
 (d.markers||[]).forEach(function(m){var mk=L.marker([m.lat,m.lng],{icon:pin(m.color||'#7c3aed',m.text||'')}).addTo(map);if(m.label)mk.bindPopup(m.label);layers.push(mk);pts.push([m.lat,m.lng])});
 if(d.walker){walker=L.marker([d.walker.lat,d.walker.lng],{icon:pin(d.walker.color||'#db2777',d.walker.label||'')}).addTo(map)}
 (d.route||[]).forEach(function(p){pts.push(p)});
 if(d.fit===true&&pts.length){map.fitBounds(L.latLngBounds(pts).pad(.2),{maxZoom:16})}
 else if(Array.isArray(d.fit)){map.setView(d.fit,15)}
 window.ReactNativeWebView&&window.ReactNativeWebView.postMessage('ready');
}
function moveWalker(w,follow,i){if(!walker){walker=L.marker([w.lat,w.lng],{icon:pin(w.color||'#db2777',w.label||'')}).addTo(map)}else{walker.setLatLng([w.lat,w.lng])}
 if(typeof i==='number'&&curRoute.length){var seg=curRoute.slice(0,Math.max(0,i)).concat([[w.lat,w.lng]]);if(trailLine){trailLine.setLatLngs(seg)}else{trailLine=L.polyline(seg,{color:'#1d4ed8',weight:5}).addTo(map)}}
 if(follow)map.panTo([w.lat,w.lng],{animate:true,duration:.3})}
document.addEventListener('message',handle);window.addEventListener('message',handle);
function handle(e){try{var d=JSON.parse(e.data);if(d.t==='render')render(d);else if(d.t==='walker')moveWalker(d.w,d.follow,d.i)}catch(x){}}
</script></body></html>`;

export default function LeafletMap({ markers, route, trail, walker, fit, style, onReady, playback }) {
  const ref = useRef(null);
  const send = (obj) => ref.current?.postMessage(JSON.stringify(obj));
  // Re-render the base layers when static props change.
  useEffect(() => { send({ t: 'render', markers, route, trail, walker, fit }); /* eslint-disable-next-line */ }, [JSON.stringify(markers), JSON.stringify(route), JSON.stringify(fit)]);
  // Imperative handle for smooth walker moves during replay — only the playback map owns it,
  // so a second (Live) map re-rendering on its poll can't steal the walker messages.
  if (playback) LeafletMap._move = (w, follow, i) => send({ t: 'walker', w, follow, i });
  return (
    <WebView ref={ref} originWhitelist={['*']} source={{ html: HTML }} style={style}
      onLoadEnd={() => send({ t: 'render', markers, route, trail, walker, fit })}
      onMessage={(e) => { if (e.nativeEvent.data === 'ready') onReady?.(); }} />
  );
}
