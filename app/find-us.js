/* SocialHub "Find us" embed for sourdoughsocialclub.com
 * Usage on any page:
 *   <div id="ssc-find-us"></div>
 *   <script src="https://jacobokochi.github.io/ssc-shifts/app/config.js"></script>
 *   <script src="https://jacobokochi.github.io/ssc-shifts/app/find-us.js"></script>
 * Shows upcoming bookings marked "Show on website". Read-only, no sign-in.
 */
(function () {
  var CFG = window.SSC_CONFIG || {}, el = document.getElementById('ssc-find-us');
  if (!el || !CFG.API_URL) return;
  var DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'], MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function t12(t){ if(!t) return ''; var p=t.split(':'), h=+p[0], m=+p[1], ap=h>=12?'pm':'am'; h=h%12||12; return m ? h+':'+(m<10?'0':'')+m+ap : h+ap; }
  function day(d){ var p=d.split('-'), dt=new Date(+p[0], +p[1]-1, +p[2]); return DOW[dt.getDay()]+', '+MON[dt.getMonth()]+' '+dt.getDate(); }
  el.innerHTML = '<p style="opacity:.6">Loading where to find us…</p>';
  fetch(CFG.API_URL, {method:'POST', body: JSON.stringify({action:'publicBookings', org: CFG.ORG || 'ssc'})})
    .then(function(r){ return r.json(); })
    .then(function(j){
      var list = (j.ok && j.data) || [];
      if (!list.length) { el.innerHTML = '<p>New dates coming soon. Follow us on Instagram for updates.</p>'; return; }
      el.innerHTML = '<ul style="list-style:none;padding:0;margin:0">' + list.slice(0, 12).map(function(b){
        var when = b.start ? ' · ' + t12(b.start) + (b.end ? '–' + t12(b.end) : '') : '';
        var where = b.address ? '<a href="https://maps.google.com/?q=' + encodeURIComponent(b.address) + '" target="_blank" rel="noopener">' + esc(b.location || b.address) + '</a>' : esc(b.location);
        return '<li style="padding:12px 0;border-bottom:1px solid rgba(127,127,127,.25)"><strong>' + day(b.date) + '</strong>' + when +
               '<br>' + esc(b.title) + (where ? ' · ' + where : '') + '</li>';
      }).join('') + '</ul>';
    })
    .catch(function(){ el.innerHTML = '<p>Schedule unavailable right now. Check our Instagram for today\'s location.</p>'; });
})();
