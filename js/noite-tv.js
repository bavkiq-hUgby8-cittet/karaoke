/**
 * A TV lembra a noite: quem cantou o quê e as fotos que a turma tirou em cada música.
 * No banco, as fotos continuam sumindo quando a música acaba. Aqui elas ficam só na TV,
 * até o Reset ou por 20 horas, para o vídeo de quem ganhar.
 */
(function () {
    'use strict';
    const U = window.KaraokeUtil, C = window.KaraokeCofre;
    if (!U || !C) return;
    const VALE = 20 * 60 * 60 * 1000, POR_MUSICA = 60, POR_NOITE = 250;
    const cofre = C.abrir('karaoke-noite-tv-' + (U.roomId() || 'principal'));
    const eu = 't' + Math.random().toString(36).slice(2, 9);
    let musicas = new Map(), fotos = new Map(), palco = null, resultado = null, placar = null, tinha = false, gente = {}, ref = null;
    const atendendo = new Map();

    /* ---------- nome da música: o título do YouTube vem cheio de "KARAOKÊ VERSION" ---------- */
    const liso = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' e ').replace(/[^a-z0-9]+/g, ' ').trim();
    let lista = null;
    function limpar(titulo) {
        const lixo = /karaok|playback|instrumental|com letra|lyric|vers[aã]o|version|backing|cover|oficial|official|\bhd\b|\b4k\b|\btom\b|ao vivo|legendad|acoustic|ac[uú]stic/i;
        let s = U.decodeHtml(titulo).replace(/[([{【][^)\]}】]*[)\]}】]/g, (m) => (lixo.test(m) ? ' ' : m)).replace(/[🎤🎵🎶🎙️]/gu, ' ');
        let p = s.split(/\s+[-–—|•~]+\s+|\s*[|•]\s*|\s*\/\/\s*/).map((x) => x.trim()).filter(Boolean);
        const bons = p.filter((x) => !/^(v[ií]deo\s+)?(karaok[eê]|playback|instrumental|com letra|lyrics?|vers[aã]o\b|version\b|hd|4k|ao vivo|cover|oficial|official)/i.test(x));
        p = (bons.length ? bons : p).map((x) => x.replace(/\s*\b(v[ií]deo\s*)?(karaok[eê]|playback|instrumental)\b.*$/i, '').replace(/^["“'‘]+|["”'’]+$/g, '').trim()).filter(Boolean);
        if (!p.length) return { t: U.decodeHtml(titulo).trim().slice(0, 80) || 'Karaokê', a: '' };
        // Se a música está na lista do Qual é a Música, usa o nome e o artista de lá.
        lista = lista || (window.KARAOKE_MUSICAS || []).map((m) => ({ t: m.t, a: m.a, lt: liso(m.t), la: liso(m.a) }));
        const l = p.map(liso), tem = (a, b) => a && b && (a === b || (Math.min(a.length, b.length) > 3 && ((' ' + a + ' ').includes(' ' + b + ' ') || (' ' + b + ' ').includes(' ' + a + ' '))));
        let achou = lista.find((m) => l.some((x, i) => x === m.lt && l.some((y, j) => j !== i && tem(y, m.la))));
        if (!achou && l.length === 1) { const x = ' ' + l[0] + ' '; achou = lista.filter((m) => m.lt && m.la && x.includes(' ' + m.lt + ' ') && x.replace(' ' + m.lt + ' ', ' ').includes(' ' + m.la + ' ')).sort((m, n) => n.lt.length - m.lt.length)[0]; }
        if (achou) return { t: achou.t, a: achou.a };
        return { t: p[0].slice(0, 80), a: (p[1] || '').slice(0, 60) };
    }

    /* ---------- guardar ---------- */
    const chave = (n) => U.scoreKey(n);
    const daMusica = (id) => [...fotos.values()].filter((f) => f.m === id);
    function esquecer(ids) {
        const ks = [];
        ids.forEach((id) => { musicas.delete(id); ks.push('m|' + id); fotos.forEach((f, k) => { if (f.m === id) { fotos.delete(k); ks.push('f|' + k); } }); });
        if (ks.length) cofre.tirar(ks);
    }
    function guardarFoto(snap) {
        const v = snap.val(), img = v && U.safeDataImage(v.image);
        if (!img || !v.singerId || fotos.has(snap.key)) return;
        if (fotos.size >= POR_NOITE || daMusica(v.singerId).length >= POR_MUSICA) return;
        const f = { m: String(v.singerId), img, de: U.cleanName(v.senderName || ''), quando: Date.now() };
        fotos.set(snap.key, f);
        cofre.por('f|' + snap.key, f);
    }
    /** Mudou quem está no palco: a música anterior só conta se teve resultado ou foto. Quem foi pulado sem cantar fica de fora. */
    function mudarPalco(fila) {
        const id = Object.keys(fila || {}).sort((a, b) => (fila[a].timestamp || 0) - (fila[b].timestamp || 0))[0], it = id && fila[id];
        if (palco && palco.id !== id) { const m = palco; palco = null; setTimeout(() => fechar(m), 900); }
        if (!it) return;
        const duo = it.partner && it.partner.id && it.partnerStatus === 'accepted';
        palco = { id, nomes: [it.name].concat(duo ? it.partner.name : []).map((n) => U.cleanName(n || '')).filter(Boolean), titulo: U.decodeHtml(it.song || ''), quando: (palco && palco.quando) || Date.now() };
    }
    function fechar(m) {
        const r = resultado, valeu = r && Date.now() - r.chegou < 20000 && U.decodeHtml(r.singerSong || '') === m.titulo && !r.usado;
        if (valeu) r.usado = true;
        if (!valeu && !daMusica(m.id).length) return;
        const pontos = {};
        if (valeu && r.duel) { pontos[chave(r.a.name)] = Number(r.pointsA) || 0; pontos[chave(r.b.name)] = Number(r.pointsB) || 0; } else if (valeu) pontos[chave(r.singerName)] = Number(r.totalScore) || 0;
        gravar({ id: m.id, nomes: m.nomes, ...limpar(m.titulo), pontos, quando: m.quando });
    }
    function gravar(m) { musicas.set(m.id, m); cofre.por('m|' + m.id, m); }
    /** Jogo Duelo: também é música cantada, mas ali não se tira foto. */
    function verDuelo(d) {
        if (!d || d.phase !== 'result' || !d.id || !d.a || !d.b || musicas.has(d.id)) return;
        const s = d.song || {}, nome = s.a ? { t: s.t, a: s.a } : limpar(s.title || s.t || '');
        gravar({ id: String(d.id), nomes: [d.a.name, d.b.name], ...nome, pontos: {}, quando: Date.now() });
    }
    function verPlacar(p) {
        placar = p;
        if (p) { tinha = true; return; }
        // Reset: começa outra noite. A música que está no palco agora continua.
        const velhas = [...musicas.keys()];
        if (tinha) { esquecer(velhas.concat([...new Set([...fotos.values()].map((f) => f.m))])); tinha = false; } else esquecer(velhas);
    }

    /* ---------- entregar ao celular de quem está em primeiro ---------- */
    async function atender(snap) {
        const pid = snap.key, v = snap.val() || {}, no = ref.child('clipe/' + pid + '/tv/' + eu);
        if (!v.pub || !v.nome) return;
        const vez = {}; atendendo.set(pid, vez);
        const vale = () => atendendo.get(pid) === vez;
        try {
            const nome = chave(v.nome), linhas = U.scoreRows(placar), topo = linhas.length && linhas[0].points > 0 ? linhas.filter((r) => r.points === linhas[0].points).map((r) => chave(r.name)) : [];
            const pessoa = gente[pid];
            const pode = topo.includes(nome) && pessoa && chave(pessoa.name) === nome;
            const minhas = pode ? [...musicas.values()].filter((m) => m.nomes.some((n) => chave(n) === nome)).sort((a, b) => a.quando - b.quando) : [];
            const ja = new Set(String(v.tem || '').split(' '));
            const envio = [];
            minhas.forEach((m) => fotos.forEach((f, k) => { if (f.m === m.id && !ja.has(k)) envio.push({ k, m: f.m, de: f.de, img: f.img }); }));
            const { minha, pub } = await C.par(), cifra = await C.juntar(minha, v.pub);
            no.onDisconnect().remove();
            const pacotes = [{ musicas: minhas.map((m) => ({ id: m.id, t: m.t, a: m.a, pontos: m.pontos[nome] || 0, quando: m.quando })) }].concat(envio);
            if (!vale()) return;
            await no.set({ pub, total: pacotes.length });
            for (let i = 0; i < pacotes.length && vale(); i += 4) {
                await Promise.all(pacotes.slice(i, i + 4).map(async (p, j) => { const s = await C.fechar(cifra, p); if (vale()) await no.child('p/' + (i + j)).set(s); }));
            }
        } catch (e) { console.warn('vídeo do karaokê', e); }
        if (!vale()) no.remove();
    }

    async function comecar(vezes) {
        if (typeof firebase === 'undefined' || !C.serve()) return;
        ref = window.KaraokeTV && window.KaraokeTV.ref();
        // O tv.js liga o banco quando a página termina de abrir.
        if (!ref) { if (vezes < 100) setTimeout(() => comecar(vezes + 1), 100); return; }
        const agora = Date.now(), velhas = [];
        (await cofre.tudo()).forEach(([k, v]) => {
            if (!v || agora - v.quando > VALE) velhas.push(k);
            else if (k.startsWith('m|')) musicas.set(k.slice(2), v); else fotos.set(k.slice(2), v);
        });
        if (velhas.length) cofre.tirar(velhas);
        const erro = (e) => console.warn('vídeo do karaokê', e);
        ref.child('photos').on('child_added', guardarFoto, erro);
        ref.child('lastResult').on('value', (s) => { const r = s.val(); if (r && r.finishedAt && (!resultado || resultado.finishedAt !== r.finishedAt)) resultado = { ...r, chegou: Date.now() }; }, erro);
        ref.child('queue').on('value', (s) => mudarPalco(s.val()), erro);
        ref.child('scores').on('value', (s) => verPlacar(s.val()), erro);
        ref.child('duel').on('value', (s) => verDuelo(s.val()), erro);
        ref.child('participants').on('value', (s) => { gente = s.val() || {}; }, erro);
        ref.child('clipe').on('child_added', atender, erro);
        ref.child('clipe').on('child_removed', (s) => atendendo.delete(s.key), erro);
    }
    window.KaraokeNoiteTV = { limpar, ver: () => ({ musicas, fotos }) };
    comecar(0);
})();
