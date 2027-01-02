function initAppHubSearch(main, filterBar, catalog, track) {
  const input = document.getElementById('searchInput');
  const suggest = document.getElementById('suggestApp');
  const note = document.getElementById('queryNote');
  const missed = new Set(), sent = new Set(), pending = new Set();
  let timer, active = '';
  function cleanQuery(value) {
    if(typeof value!=='string') return '';
    const text=value.trim().replace(/\s+/g,' ');
    if(text.length<2 || text.length>50 || text.split(' ').length>6) return '';
    if(!/^[a-zа-яё0-9][a-zа-яё0-9 +#-]*$/i.test(text) || !/[a-zа-яё]/i.test(text)) return '';
    if((text.match(/\d/g)||[]).length>4 || /парол|password|token|секрет|логин|почт|телефон|https?|www|secret|ключ/i.test(text)) return '';
    if(/[a-zа-яё0-9]{20,}/i.test(text)) return '';
    return text.toLowerCase();
  }
  function showSuggestion() {
    suggest.hidden = !active;
    if (!active) { note.textContent = ''; return; }
    suggest.disabled = sent.has(active) || pending.has(active);
    suggest.textContent = sent.has(active) ? 'Предложение отправлено' :
      pending.has(active) ? 'Отправляем…' : 'Предложить добавить «' + input.value.trim() + '»';
    note.textContent = 'Запросы без результатов учитываются в статистике. Не вводи личные данные.';
  }
  async function logMiss(query) {
    if (missed.has(query)) return;
    missed.add(query);
    const result = await track({kind:'miss',query});
    if (!result?.ok) missed.delete(query);
  }
  function updateMiss(empty) {
    clearTimeout(timer);
    active = empty ? cleanQuery(input.value) : '';
    showSuggestion();
    if (!active || active.length < 3 || input.matches(':disabled')) return;
    const query = active;
    timer = setTimeout(() => {
      if (query === active && !document.hidden) logMiss(query);
    }, 2000);
  }
  suggest.addEventListener('click', async () => {
    const query = active;
    if (!query || sent.has(query) || pending.has(query)) return;
    pending.add(query);
    showSuggestion();
    const response = await track({kind:'suggest',query});
    pending.delete(query);
    if (response?.ok) sent.add(query);
    if (active !== query) return;
    showSuggestion();
    if (!response?.ok) note.textContent = 'Не удалось отправить. Попробуй ещё раз.';
  });

  /* ── Фильтрация по категории ── */
  filterBar.addEventListener('click', e => {
    const btn = e.target.closest('.filter-btn');
    if (!btn) return;

    filterBar.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    btn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });

    applySearch('');
    const cat = btn.dataset.cat;
    document.querySelectorAll('.section').forEach(sec => {
      sec.classList.toggle('hidden', cat !== 'all' && sec.dataset.cat !== cat);
      sec.querySelectorAll('.card').forEach(c => c.style.display = '');
    });
    document.getElementById('searchInput').value = '';
    document.getElementById('noResults').classList.remove('visible');
  });

  // Индекс строится один раз из каталога, без списков псевдонимов.
  const ru = 'йцукенгшщзхъфывапролджэячсмитьбюё';
  const en = "qwertyuiop[]asdfghjkl;'zxcvbnm,." + String.fromCharCode(96);
  const latin = 'y ts u k e n g sh sh z h _ f y v a p r o l d zh e ya ch s m i t _ b yu e'.split(' ');
  function swap(text, from, to) {
    return Array.from(text, c => to[from.indexOf(c)] ?? c).join('');
  }
  function sound(text) {
    return swap(text, ru, latin).replace(/_|ь|ъ/g,'')
      .replace(/chr/g,'hr').replace(/kh/g,'h').replace(/ph/g,'f')
      .replace(/ck|c(?=[aouklr])/g,'k').replace(/c(?=[eiy])/g,'s')
      .replace(/w/g,'v').replace(/x/g,'ks').replace(/ee|ea/g,'i').replace(/you/g,'yu')
      .replace(/([a-z])\1+/g,'$1').replace(/([^aeiou])e$/,'$1');
  }
  const words = s => s.toLowerCase().match(/[a-zа-яё0-9]+/g) || [];
  // Дополнительное чтение латинских названий. Сохраняем и исходный вариант.
  function readings(tokens) {
    const keys=new Set();
    for(const word of [...tokens,tokens.join('')]) {
      keys.add(sound(word));
      if(!/^[a-z]+$/.test(word)) continue;
      const spoken=word.replace(/([aeiou])yu/g,'$1u').replace(/([a-z])a([a-z])e(?=s?$)/g,'$1ey$2')
        .replace(/ai/g,'ey').replace(/ire/g,'ayr').replace(/io(?=[a-z])/g,'ayo')
        .replace(/aw/g,'o').replace(/([a-z])a(?=[n])/g,'$1e').replace(/^a(?=ny)/,'e').replace(/ny$/,'ni');
      keys.add(sound(spoken));
      if(/^[a-z]a[a-z]e$/.test(word)) keys.add(sound(word.replace(/a([a-z])e$/,'i$1')));
      if(word.length<=4 && word.endsWith('c')) keys.add(sound(word.slice(0,-1)+'s'));
    }
    return [...keys].filter(Boolean);
  }
  function near(a,b) {
    const n = Math.min(a.length,b.length);
    const limit = n >= 8 ? 2 : 1;
    if (n < 4 || Math.abs(a.length-b.length) > limit || a.length > 40) return false;
    let prev, row = Array.from({length:b.length+1},(_,i)=>i);
    for(let i=1;i<=a.length;i++) {
      const next = [i];
      for(let j=1;j<=b.length;j++) {
        next[j] = Math.min(row[j]+1,next[j-1]+1,row[j-1]+Number(a[i-1]!==b[j-1]));
        if(i>1 && j>1 && a[i-1]===b[j-2] && a[i-2]===b[j-1])
          next[j] = Math.min(next[j],prev[j-2]+1);
      }
      prev=row; row=next;
    }
    return row[b.length] <= limit;
  }
  const groups = Array.from(main.querySelectorAll('.section'), section => {
    const cat = catalog.find(c=>c.id===section.dataset.cat);
    const items = Array.from(section.querySelectorAll('.card'), (card,i)=>{
      const app=cat.apps[i], name=app.name.toLowerCase(), tokens=words(name);
      return {card,name,tokens,sounds:readings(tokens),desc:app.desc.toLowerCase()};
    });
    return {section,items};
  });
  function rank(item,q) {
    if(item.name===q) return 100;
    if(item.name.includes(q)) return 90;
    if(item.tokens.join('').includes(q)) return 85;
    const terms=words(q).filter(t=>!['как','чем','для','на','и','в'].includes(t));
    if(!terms.length) return item.desc.includes(q)?10:0;
    if(terms.join('').length>=3 && item.sounds.includes(sound(terms.join('')))) return 82;
    let score=80;
    for(const t of terms) {
      const key=sound(t);
      if(item.name.includes(t)) continue;
      if(key.length>=2 && item.sounds.some(s=>s===key || (key.length>=3 && s.startsWith(key)))) score=Math.min(score,70);
      else if(item.tokens.some(w=>near(w,t)) || item.sounds.some(w=>near(w,key))) score=Math.min(score,50);
      else if(item.desc.includes(t)) score=Math.min(score,20);
      else if(terms.length>1 && t.length>=5 && /[а-яё]/.test(t) && item.desc.includes(t.slice(0,Math.max(4,t.length-3)))) score=Math.min(score,10);
      else return 0;
    }
    return score;
  }
  function applySearch(q) {
    const variants=[q];
    for(const [from,to] of [[ru,en],[en,ru]]) {
      const alt=swap(q,from,to);
      if(alt!==q && /^[a-zа-яё0-9 ]+$/.test(alt)) variants.push(alt);
    }
    const spokenKey=/^[а-яё ]{3,}$/.test(q) ? sound(q.replace(/ +/g,'')) : '';
    const direct=spokenKey && groups.some(g=>g.items.some(i=>i.sounds.includes(spokenKey)));
    let count=0;
    const ordered=groups.map(({section,items})=>{
      const matches=items.map(item=>({card:item.card,score:q?Math.max(...variants.map(v=>rank(item,v))):1}));
      if(direct) for(const hit of matches) if(hit.score<70) hit.score=0;
      matches.sort((a,b)=>b.score-a.score);
      for(const {card,score} of matches) {
        card.style.display=score?'':'none';
        if(score) count++;
      }
      const grid=section.querySelector('.grid');
      matches.forEach(({card},i)=>{
        if(grid.children[i]!==card) grid.insertBefore(card,grid.children[i]);
      });
      section.classList.toggle('hidden',!matches[0]?.score);
      return {section,score:matches[0]?.score||0};
    });
    ordered.sort((a,b)=>b.score-a.score).forEach(({section},i)=>{
      if(main.children[i]!==section) main.insertBefore(section,main.children[i]);
    });
    updateMiss(!count && !!q);
    document.getElementById('noResults').classList.toggle('visible',!count && !!q);
  }
  document.getElementById('searchInput').addEventListener('input',function(){
    filterBar.querySelectorAll('.filter-btn').forEach(b=>b.classList.toggle('active',b.dataset.cat==='all'));
    applySearch(this.value.trim().toLowerCase().slice(0,100));
  });
}
