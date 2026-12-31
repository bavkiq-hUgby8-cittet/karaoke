/**
 * Vídeo de quem ganhou o Qual é a Música ou o Karaokê, para Stories e WhatsApp.
 * É feito no próprio celular, só quando a pessoa pede: nada é enviado nem guardado em lugar nenhum.
 * A trilha é uma melodia do próprio jogo, criada aqui. As músicas da partida aparecem só pelo nome,
 * porque o Deezer não deixa guardar o áudio dos trechos.
 */
window.VideoCampeao = (function () {
    'use strict';
    const lim = (q) => Math.max(0, Math.min(1, q));
    const TIPOS = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    let janela = null, palco = null, quadro = 0, inicio = 0, ultimo = 0, gravando = null, pronto = null, versao = 0, arquivo = 'qual-e-a-musica', megas = 0, acesa = null, ctx = null, url = null, repetiu = false, foco = null;

    const imagem = (src) => new Promise((ok) => { if (!src) { ok(null); return; } const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
    const script = (src) => new Promise((ok, erro) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => { s.remove(); erro(new Error(src)); }; document.head.append(s); });
    let pecas = null;
    /** O 3D só é baixado quando alguém pede o vídeo. Se ele falhar, o desenho em camadas dá conta. */
    function trazer() {
        pecas = pecas || (async () => {
            if (!window.THREE) await script('vendor/three.min.js?v=128').catch((e) => console.warn(e));
            if (!window.VideoPalco) await script('js/video-palco.js?v=20261231k');
        })().catch((e) => { pecas = null; throw e; });
        return pecas;
    }

    /* ---------- trilha: melodia própria, montada nota por nota ---------- */
    async function trilha(total, boom) {
        const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext, taxa = 44100, a = new Off(1, Math.ceil((total + .1) * taxa), taxa);
        const geral = a.createGain(), comp = a.createDynamicsCompressor(); geral.gain.value = .8; geral.connect(comp).connect(a.destination);
        geral.gain.setValueAtTime(.8, Math.max(0, total - 1)); geral.gain.linearRampToValueAtTime(0, total);
        const hz = (m) => 440 * 2 ** ((m - 69) / 12);
        const nota = (m, t, d, tipo, v, dest = geral) => { if (t >= total) return; const o = a.createOscillator(), g = a.createGain(); o.type = tipo; o.frequency.value = hz(m); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + .012); g.gain.exponentialRampToValueAtTime(.001, t + d); o.connect(g).connect(dest); o.start(t); o.stop(t + d + .02); };
        const ruido = a.createBuffer(1, taxa, taxa), r = ruido.getChannelData(0); for (let i = 0; i < taxa; i++) r[i] = Math.random() * 2 - 1;
        const chiado = (t, d, v, corte, tipo = 'highpass') => { if (t >= total) return; const s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain(); s.buffer = ruido; f.type = tipo; f.frequency.value = corte; g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.001, t + d); s.connect(f).connect(g).connect(geral); s.start(t); s.stop(t + d); };
        const bumbo = (t, v = .8) => { if (t >= total) return; const o = a.createOscillator(), g = a.createGain(); o.frequency.setValueAtTime(165, t); o.frequency.exponentialRampToValueAtTime(45, t + .15); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.001, t + .26); o.connect(g).connect(geral); o.start(t); o.stop(t + .28); };
        // suspense: rufar crescendo até o troféu estourar
        for (let t = .15, i = 0; t < boom - .05; t += .075, i++) chiado(t, .07, .05 + .22 * (t / boom) ** 2, 1500, 'bandpass');
        [.3, .72, 1.02].forEach((t) => bumbo(t, .6));
        nota(60, .1, 1.6, 'triangle', .1); nota(67, .8, 1, 'triangle', .1);
        chiado(boom, 1.6, .45, 5000); bumbo(boom, 1);
        const b = 60 / 124, m = b / 2; // meio tempo
        const acordes = [[48, 60, 64, 67], [45, 57, 60, 64], [41, 57, 60, 65], [43, 55, 59, 62]];
        const canto = [[76, 79, 84, 79, 76, 0, 79, 0], [81, 84, 81, 79, 76, 0, 72, 0], [77, 81, 84, 81, 77, 0, 81, 0], [79, 83, 86, 83, 79, 0, 74, 0], [84, 0, 83, 84, 79, 0, 76, 79], [81, 0, 79, 81, 76, 0, 72, 76], [77, 79, 81, 84, 86, 0, 84, 0], [83, 86, 83, 79, 86, 0, 0, 0]];
        for (let t = boom, k = 0; t < total; t += m, k++) {
            const comp4 = Math.floor(k / 8), e = k % 8, ac = acordes[comp4 % 4], n = canto[comp4 % 8][e];
            if (n) { nota(n, t, .34, 'square', .075); nota(n + 12, t, .2, 'sine', .05); }
            if (e % 2 === 1) ac.slice(1).forEach((x) => nota(x, t, .18, 'sawtooth', .035));
            if ([0, 3, 4, 6].includes(e)) nota(ac[0] - (e === 6 ? 5 : 12) + (e === 6 ? 0 : 0), t, .3, 'triangle', .34);
            if (e % 2 === 0) bumbo(t, .62);
            if (e === 2 || e === 6) chiado(t, .14, .26, 1700, 'bandpass');
            chiado(t, .04, e % 2 ? .1 : .05, 8000);
        }
        return a.startRendering();
    }

    /* ---------- prévia e gravação ---------- */
    function rodar(agora) {
        quadro = requestAnimationFrame(rodar);
        if (agora - ultimo < 29) return; // 30 quadros por segundo bastam e deixam folga para gravar
        ultimo = agora;
        const t = Math.max(0, (agora - inicio) / 1000);
        if (gravando) { progresso(lim(t / palco.total)); if (t >= palco.total) { palco.pintar(palco.total - .01); gravando(false); return; } palco.pintar(t); }
        else if (!document.hidden) palco.pintar(t % palco.total);
    }
    async function gravar(semSom) {
        const minha = ++versao;
        manterAcesa();
        if (gravando) gravando(true);
        pronto = null; mostrarPalco(); estado('fazendo');
        const tipo = window.MediaRecorder && palco.tela.captureStream && TIPOS.find((t) => MediaRecorder.isTypeSupported(t));
        if (!tipo) { inicio = performance.now(); await fotografar('Este navegador não grava vídeo, então fiz uma imagem.'); return; }
        const fluxo = palco.tela.captureStream(30); let fonte = null;
        if (!semSom && ctx) try {
            const buf = await trilha(palco.total, palco.boom);
            if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise((ok) => setTimeout(ok, 800))]);
            // som parado estraga a gravação: melhor gravar sem ele
            if (ctx.state === 'running') { const saida = ctx.createMediaStreamDestination(); fonte = ctx.createBufferSource(); fonte.buffer = buf; fonte.connect(saida); fluxo.addTrack(saida.stream.getAudioTracks()[0]); }
        } catch (e) { console.warn(e); fonte = null; }
        if (minha !== versao) return;
        const rec = new MediaRecorder(fluxo, { mimeType: tipo, videoBitsPerSecond: Math.round(megas ? Math.max(1.5e6, Math.min(6e6, megas * 8e6 / palco.total - 128000)) : 6e6), audioBitsPerSecond: 128000 }), partes = [];
        rec.ondataavailable = (e) => { if (e.data.size) partes.push(e.data); };
        const fim = new Promise((ok) => { rec.onstop = ok; });
        let parado = false, cancelado = false;
        const encerrar = (cancela) => { if (parado) return; parado = true; cancelado = cancela; if (rec.state !== 'inactive') rec.stop(); if (fonte) try { fonte.stop(); } catch (e) { /* já parou */ } };
        const sumiu = () => { if (document.hidden) encerrar(true); };
        document.addEventListener('visibilitychange', sumiu);
        gravando = encerrar; inicio = performance.now(); palco.pintar(0); rec.start(500); if (fonte) fonte.start();
        await fim;
        document.removeEventListener('visibilitychange', sumiu);
        if (gravando === encerrar) gravando = null;
        fluxo.getTracks().forEach((f) => f.stop());
        if (minha !== versao || !janela) return;
        inicio = performance.now();
        if (cancelado || !partes.length) { estado('refazer'); return; }
        const mp4 = tipo.includes('mp4'), mime = mp4 ? 'video/mp4' : 'video/webm', arq = new File([new Blob(partes, { type: mime })], `${arquivo}.${mp4 ? 'mp4' : 'webm'}`, { type: mime });
        const durou = await duracao(arq);
        if (minha !== versao || !janela) return;
        if (durou && durou < palco.total * .85) { if (!repetiu) { repetiu = true; return gravar(true); } await fotografar('Seu celular não deu conta do vídeo, então fiz uma imagem.'); return; }
        pronto = arq; mostrarVideo(); estado('pronto');
    }
    /** A gravação leva o tempo do vídeo: sem isto, o celular apaga a tela sozinho no meio. Nem todo aparelho deixa. */
    function manterAcesa() {
        if (!acesa && navigator.wakeLock) navigator.wakeLock.request('screen').then((l) => { if (!janela) { l.release(); return; } acesa = l; l.addEventListener('release', () => { if (acesa === l) acesa = null; }); }).catch(() => {});
    }
    const duracao = (f) => new Promise((ok) => { const v = document.createElement('video'), u = URL.createObjectURL(f), fim = (n) => { URL.revokeObjectURL(u); ok(n); }; v.preload = 'metadata'; v.muted = true; v.onloadedmetadata = () => fim(Number.isFinite(v.duration) ? v.duration : 0); v.onerror = () => fim(0); setTimeout(() => fim(0), 4000); v.src = u; });
    const congelar = () => new Promise((ok) => { palco.pintar(palco.melhor); palco.tela.toBlob((b) => ok(b && new File([b], `${arquivo}.jpg`, { type: 'image/jpeg' })), 'image/jpeg', .93); });
    async function fotografar(motivo) { pronto = await congelar(); estado(pronto ? 'pronto' : 'refazer'); if (pronto && motivo) aviso(motivo); }

    /* ---------- janela ---------- */
    const $ = (s) => janela.querySelector(s);
    const aviso = (t) => { $('.vc-aviso').textContent = t; };
    const progresso = (q) => { const n = Math.round(q * 100), b = $('.vc-principal'); b.style.setProperty('--q', `${n}%`); b.querySelector('span').textContent = `Preparando o vídeo: ${n}%`; };
    const podeMandar = (f) => !!(navigator.canShare && navigator.share && navigator.canShare({ files: [f] }));
    function estado(e) {
        const b = $('.vc-principal'), t = b.querySelector('span');
        b.classList.toggle('fazendo', e === 'fazendo'); b.disabled = e === 'fazendo'; $('.vc-miudos').hidden = e !== 'pronto';
        if (e === 'fazendo') { progresso(0); aviso('Deixe esta tela aberta até terminar.'); }
        if (e === 'pronto') { const foto = pronto.type.startsWith('image'); t.textContent = podeMandar(pronto) ? '📤 Compartilhar' : foto ? 'Salvar a imagem' : 'Salvar o vídeo'; aviso(podeMandar(pronto) ? 'Pronto! Mande para Stories, WhatsApp ou onde quiser.' : 'Pronto! Depois de salvar, mande pelo aplicativo que preferir.'); $('.vc-salvar').hidden = !podeMandar(pronto); $('.vc-imagem').hidden = foto; }
        if (e === 'refazer') { t.textContent = '🎬 Fazer o vídeo'; aviso('O vídeo parou no meio. Toque para fazer de novo, com esta tela aberta.'); }
    }
    function mostrarPalco() { soltar(); palco.tela.setAttribute('role', 'img'); palco.tela.setAttribute('aria-label', 'Prévia do vídeo de quem ganhou'); $('.vc-previa').replaceChildren(palco.tela); }
    function mostrarVideo() { const v = document.createElement('video'); url = URL.createObjectURL(pronto); v.src = url; v.controls = true; v.loop = true; v.playsInline = true; v.autoplay = true; v.muted = false; $('.vc-previa').replaceChildren(v); cancelAnimationFrame(quadro); quadro = 0; const p = v.play(); if (p && p.catch) p.catch(() => {}); }
    function soltar() { if (url) { URL.revokeObjectURL(url); url = null; } if (!quadro && palco) quadro = requestAnimationFrame(rodar); }
    function salvar(f) { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
    async function mandar(f) {
        if (!podeMandar(f)) { salvar(f); return; }
        try { await navigator.share({ files: [f] }); } catch (e) { if (e.name !== 'AbortError') { salvar(f); aviso('O celular não abriu o compartilhar. Salvei nos downloads.'); } }
    }
    function fechar() {
        versao += 1; if (acesa) { acesa.release().catch(() => {}); acesa = null; } if (gravando) { gravando(true); gravando = null; }
        cancelAnimationFrame(quadro); quadro = 0; if (url) { URL.revokeObjectURL(url); url = null; }
        pronto = null; palco = null; if (janela) janela.remove(); janela = null;
        document.removeEventListener('keydown', tecla); if (foco && foco.focus) foco.focus(); foco = null;
    }
    const tecla = (e) => { if (e.key === 'Escape') fechar(); };

    /**
     * Abre a janela e já começa a gravar. Chame direto do toque, para o som ser liberado.
     * d = { campeoes:[{nome,pontos,acertos,foto}], podio:[{nome,pontos,lugar,foto}], musicas:[{t,a}], rodadas, data }
     * No Karaokê vem também cenas:[{t,a,fotos:[{foto,de}]}], os textos (jogo, rotulo, convite), o nome do arquivo e o peso máximo em megas.
     * d pode ser uma função que busca tudo isso: ela recebe quem mostra o aviso na tela.
     */
    async function abrir(d) {
        fechar(); foco = document.activeElement; repetiu = false;
        try { ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state !== 'running') ctx.resume().catch(() => {}); } catch (e) { ctx = null; }
        janela = document.createElement('div'); janela.className = 'vc'; janela.setAttribute('role', 'dialog'); janela.setAttribute('aria-modal', 'true'); janela.setAttribute('aria-label', 'Vídeo de quem ganhou');
        janela.innerHTML = '<button class="vc-fechar" type="button" aria-label="Fechar">✕</button><div class="vc-previa"><p>Montando o vídeo...</p></div><button class="vc-principal fazendo" type="button" disabled><span>Montando o vídeo...</span></button><p class="vc-aviso" role="status"></p><div class="vc-miudos" hidden><button class="vc-salvar" type="button">Salvar no celular</button><button class="vc-imagem" type="button">Só a imagem</button></div>';
        document.body.append(janela); document.addEventListener('keydown', tecla);
        $('.vc-fechar').addEventListener('click', fechar); $('.vc-fechar').focus();
        $('.vc-principal').addEventListener('click', () => { if (pronto) mandar(pronto); else { repetiu = false; tentar(); } });
        $('.vc-salvar').addEventListener('click', () => pronto && salvar(pronto));
        $('.vc-imagem').addEventListener('click', async () => { const f = await congelar(); if (f) mandar(f); });
        const esta = janela, tentar = () => gravar(false).catch((e) => { console.error(e); gravando = null; if (janela === esta) estado('refazer'); });
        try {
            if (typeof d === 'function') d = await d((t) => { if (janela === esta) $('.vc-previa').firstChild.textContent = t; });
            if (janela !== esta) return;
            arquivo = d.arquivo || 'qual-e-a-musica'; megas = d.megas || 0;
            const pessoas = async (l) => Promise.all(l.map(async (p) => ({ ...p, img: await imagem(p.foto) })));
            const [campeoes, podio] = await Promise.all([pessoas(d.campeoes), pessoas(d.podio), trazer(), Promise.race([Promise.all(["400 40px 'Lilita One'", "800 40px 'Outfit'"].map((f) => document.fonts && document.fonts.load ? document.fonts.load(f).catch(() => {}) : 0)), new Promise((ok) => setTimeout(ok, 3000))])]);
            if (janela !== esta) return;
            const cenas = d.cenas && (await Promise.all(d.cenas.map(async (c) => ({ ...c, fotos: (await pessoas(c.fotos)).filter((f) => f.img) }))));
            if (janela !== esta) return;
            const vazias = cenas ? cenas.filter((c) => !c.fotos.length) : [];
            palco = window.VideoPalco.montar({ ...d, campeoes, podio, ...(cenas && { cenas: cenas.filter((c) => c.fotos.length), musicas: [...d.musicas, ...vazias] }) });
            inicio = performance.now(); mostrarPalco();
            await tentar();
        } catch (e) {
            console.error(e); if (janela !== esta) return;
            aviso('Não consegui montar o vídeo agora. Confira a internet e tente de novo.'); $('.vc-principal span').textContent = 'Fechar'; const b = $('.vc-principal'), n = b.cloneNode(true); n.disabled = false; n.classList.remove('fazendo'); n.addEventListener('click', fechar); b.replaceWith(n);
        }
    }
    return { abrir, fechar, trilha, arquivo: () => pronto };
})();
