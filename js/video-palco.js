/**
 * Filme de quem ganhou o Qual é a Música, em 3D: o troféu pula, estoura e a foto sai de dentro girando.
 * Cada quadro depende só do tempo t, então a prévia, a gravação e a imagem saem iguais.
 * Tudo é montado no próprio celular. Sem 3D no aparelho, usa o desenho em camadas (montar2d).
 * O vídeo do Karaokê usa o mesmo filme, com cenas a mais: cada música cantada e as fotos que tiraram nela (o.cenas).
 */
window.VideoPalco = (function () {
    'use strict';
    const L = 720, A = 1280, FONTE = "'Lilita One', 'Outfit', sans-serif", TEXTO = "800 {t}px 'Outfit', sans-serif";
    let R, cam, env, cena;
    const lim = (q) => Math.max(0, Math.min(1, q));
    const suave = (q) => { q = lim(q); return q * q * (3 - 2 * q); };
    const pulo = (q) => { q = lim(q); return 1 + 2.4 * (q - 1) ** 3 + 1.4 * (q - 1) ** 2; };
    const quica = (q) => { q = lim(q); const n = 7.5625, d = 2.75; if (q < 1 / d) return n * q * q; if (q < 2 / d) return n * (q -= 1.5 / d) * q + .75; if (q < 2.5 / d) return n * (q -= 2.25 / d) * q + .9375; return n * (q -= 2.625 / d) * q + .984375; };
    const sorte = (i, k = 1) => { const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); };
    const folha = (l, a) => { const c = document.createElement('canvas'); c.width = l; c.height = a; return [c, c.getContext('2d')]; };
    const FUNDOS = [['#7c3aed', '#25096b'], ['#0fa3c4', '#0b2f6b'], ['#ff8a00', '#8f1d3f'], ['#e0246f', '#5b0b4a']];
    const CORES = ['#ff2e88', '#22c5e8', '#ffc83d', '#2df5b0', '#8b5cf6', '#ff8a00', '#fff6df'];

    /** Tempos do filme, iguais nos dois desenhos. */
    function roteiro(o) {
        const F = { abre: 0, foto: 2.6 }, paginas = [];
        let t = 2.6 + 3.7;
        const fixo = t + 3.4 + (o.podio.length > 1 ? 4.2 : 0);
        F.cenas = album(o.cenas || [], fixo).map((c) => { const ini = t; t += .45; const telas = c.telas.map((fotos) => { const a = t; t += parada(fotos.length); return { ini: a, fim: t, fotos }; }); return { ini, fim: t, musica: c.musica, telas }; });
        const n = Math.min(o.musicas.length, o.cenas ? 20 : 10), cada = Math.ceil(n / Math.ceil(n / 5) || 1); // 7 músicas viram 4 e 3, não 5 e 2
        for (let i = 0; i < n; i += cada) paginas.push(o.musicas.slice(i, Math.min(n, i + cada)));
        F.paginas = paginas.map((p) => { const ini = t; t += 2 + p.length * .34; return ini; });
        if (o.podio.length > 1) { F.podio = t; t += 4.2; }
        F.fim = t; t += 3.4;
        return { F, paginas, total: t };
    }
    /** Quanto tempo a tela com n fotos fica parada. */
    const parada = (n) => (n < 2 ? 2 : n < 5 ? 1.7 + n * .32 : 2.2 + n * .17);
    /** Todas as fotos entram. Com poucas, uma por tela; com muitas, até nove juntas, para o filme não passar de uns 45 segundos. */
    function album(cenas, fixo) {
        let feito = [];
        for (const max of [1, 2, 4, 6, 9]) {
            feito = cenas.map((c) => { const n = c.fotos.length, k = Math.ceil(n / max), telas = []; for (let i = 0, a = 0; i < k; i++) { const b = Math.round((i + 1) * n / k); telas.push(c.fotos.slice(a, b)); a = b; } return { musica: c, telas }; });
            if (fixo + feito.reduce((s, c) => s + .45 + c.telas.reduce((x, f) => x + parada(f.length), 0), 0) <= 45) break;
        }
        return feito;
    }
    /** Lugar de cada foto na tela: { x, y, w, h, giro }, centro em 0. A foto aparece inteira, sempre quadrada. */
    const LINHAS = [[], [1], [1, 1], [1, 2], [2, 2], [2, 1, 2], [2, 2, 2], [2, 3, 2], [3, 2, 3], [3, 3, 3]];
    function vagas(n, larg, alt) {
        const ls = LINHAS[n], pe = n < 5 ? .2 : .06, folga = .06, w = Math.min(larg / Math.max(...ls) - folga, (alt / ls.length - folga) / (1 + pe)), h = w * (1 + pe), out = [];
        ls.forEach((k, i) => { for (let j = 0; j < k; j++) out.push({ x: (j - (k - 1) / 2) * (w + folga) + (n === 2 ? (i ? 1 : -1) * Math.min(.5, (larg - w) / 2) : 0), y: ((ls.length - 1) / 2 - i) * (h + folga), w, h, giro: (sorte(out.length, n) - .5) * (n < 3 ? .1 : .05) }); });
        return out;
    }
    /** Foto com moldura branca. Embaixo, quem tirou. */
    function moldura(f, v, larg) {
        const alt = Math.round(larg * v.h / v.w), [c, x] = folha(larg, alt), m = larg * .045, l = larg - m * 2;
        x.fillStyle = '#fffdf8'; x.beginPath(); if (x.roundRect) x.roundRect(0, 0, larg, alt, larg * .04); else x.rect(0, 0, larg, alt); x.fill();
        const w = f.img.naturalWidth || f.img.width, h = f.img.naturalHeight || f.img.height, e = Math.min(l / w, l / h);
        x.fillStyle = '#1c0750'; x.fillRect(m, m, l, l); x.imageSmoothingQuality = 'high'; x.drawImage(f.img, m + (l - w * e) / 2, m + (l - h * e) / 2, w * e, h * e);
        if (f.de && alt - larg > larg * .1) { x.fillStyle = '#5b1aa8'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = `400 ${larg * .085}px ${FONTE}`; x.fillText(cortar(x, `📸 ${f.de}`, l), larg / 2, (alt + l + m) / 2); }
        return c;
    }
    /** Nome curto do pódio: "Maria Fernanda" vira "Maria", mas "Tio Zeca" fica inteiro. */
    const curto = (n) => { const p = String(n).split(/\s+/); return p[1] && Array.from(p[0]).length <= 3 ? `${p[0]} ${p[1]}` : p[0]; };
    const cortar = (x, txt, max) => { if (x.measureText(txt).width <= max) return txt; let s = txt; while (s.length > 1 && x.measureText(s + '…').width > max) s = s.slice(0, -1); return s.trim() + '…'; };
    /** Rosto redondo: a foto cortada no centro ou, sem foto, a inicial. No empate, um pedaço para cada pessoa. */
    function rosto(pessoas, n) {
        const [c, x] = folha(n, n), k = pessoas.length;
        pessoas.forEach((p, i) => {
            const l = n / k;
            x.save(); x.beginPath(); x.rect(i * l, 0, l, n); x.clip();
            if (p.img) { const w = p.img.naturalWidth || p.img.width, h = p.img.naturalHeight || p.img.height, e = Math.max(l / w, n / h) * (k > 1 ? 1 : 1.02); x.imageSmoothingQuality = 'high'; x.drawImage(p.img, i * l + (l - w * e) / 2, (n - h * e) * .4, w * e, h * e); }
            else { const g = x.createLinearGradient(i * l, 0, (i + 1) * l, n); g.addColorStop(0, i % 2 ? '#0fa3c4' : '#7c3aed'); g.addColorStop(1, i % 2 ? '#2df5b0' : '#ff2e88'); x.fillStyle = g; x.fillRect(i * l, 0, l, n); x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = `400 ${n * (k > 1 ? .36 : .56)}px ${FONTE}`; x.fillText((Array.from(p.nome || '?')[0] || '?').toUpperCase(), (i + .5) * l, n * .53); }
            x.restore();
            if (i) { x.fillStyle = '#ffc83d'; x.fillRect(i * l - n * .008, 0, n * .016, n); }
        });
        return c;
    }
    const frases = (o) => ({
        nomes: o.campeoes.map((p) => p.nome).join(' e '),
        pontos: `${o.campeoes[0].pontos} pontos`,
        lugar: o.campeoes.length > 1 ? 'Empate em primeiro!' : 'Primeiro lugar!',
        acertos: o.rotulo || (o.campeoes.length > 1 ? 'Músicas que acertaram' : `Acertou ${o.campeoes[0].acertos} de ${o.rodadas} músicas`),
        jogo: o.jogo || 'Qual é a Música?',
        convite: o.convite || 'Na próxima, quero ver você!'
    });

    /* ================= 3D ================= */
    const tinta = (c) => new THREE.Color(c).convertSRGBToLinear();
    const textura = (c) => { const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = 4; return t; };
    const lustro = (cor, extra) => new THREE.MeshPhysicalMaterial({ color: tinta(cor), roughness: .24, clearcoat: 1, clearcoatRoughness: .12, ...extra });
    const ouro = (extra) => new THREE.MeshStandardMaterial({ color: tinta('#ffd84f'), metalness: .55, roughness: .24, envMapIntensity: 1.35, emissive: tinta('#a85f00'), emissiveIntensity: .35, ...extra });
    const chapado = (cor) => new THREE.MeshBasicMaterial({ color: tinta(cor) });
    function malha(g, m, x = 0, y = 0, z = 0) { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); return o; }
    function retangulo(l, a, r) { const s = new THREE.Shape(), x = -l / 2, y = -a / 2; s.moveTo(x + r, y); s.lineTo(x + l - r, y); s.quadraticCurveTo(x + l, y, x + l, y + r); s.lineTo(x + l, y + a - r); s.quadraticCurveTo(x + l, y + a, x + l - r, y + a); s.lineTo(x + r, y + a); s.quadraticCurveTo(x, y + a, x, y + a - r); s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y); return s; }
    const chapa = (forma, fundo, b = .02) => new THREE.ExtrudeGeometry(forma, { depth: fundo, bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 3, curveSegments: 10 });

    function preparar() {
        if (R) return;
        R = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
        R.setPixelRatio(1); R.setSize(L, A, false); R.outputEncoding = THREE.sRGBEncoding;
        cam = new THREE.PerspectiveCamera(35, L / A, .1, 60);
        const est = new THREE.Scene(); est.background = tinta('#4a3a72');
        [['#ffffff', 3.6, -3, 4, 3, 2.5, 5], ['#ffd9a0', 2.8, 4, 2, 2, 2, 4], ['#7be8ff', 2.4, 0, -4, 4, 6, 1.5], ['#ff7ab8', 2.6, 4, 0, -4, 3, 3], ['#ffffff', 1.6, 0, 1, 6, 5, .5]].forEach(([c, f, a, b, d, w, h]) => { const m = malha(new THREE.BoxGeometry(w, h, .2), new THREE.MeshBasicMaterial({ color: tinta(c).multiplyScalar(f) }), a, b, d); m.lookAt(0, 0, 0); est.add(m); });
        env = new THREE.PMREMGenerator(R).fromScene(est, .04).texture;
    }

    function fazerTrofeu() {
        const g = new THREE.Group(), o = ouro({ side: THREE.DoubleSide });
        const perfil = [[.0, -1.02], [.62, -1.02], [.62, -.86], [.44, -.8], [.17, -.66], [.13, -.5], [.24, -.4], [.6, -.2], [.86, .12], [.97, .5], [1, .82], [1.05, .86], [1.05, .93], [.97, .93], [.9, .5], [.78, .16], [.5, -.12], [0, -.2]].map(([a, b]) => new THREE.Vector2(a, b));
        g.add(malha(new THREE.LatheGeometry(perfil, 72), o));
        g.add(malha(new THREE.CylinderGeometry(.74, .8, .24, 60), lustro('#5b1aa8'), 0, -1.13, 0));
        [-1, 1].forEach((s) => { const a = malha(new THREE.TorusGeometry(.36, .075, 16, 44, Math.PI * 1.25), o, s * .98, .38, 0); a.rotation.z = s > 0 ? -Math.PI * .62 : Math.PI * .37; g.add(a); });
        const luz = malha(new THREE.CircleGeometry(.93, 48), chapado('#fff1a8'), 0, .74, 0); luz.rotation.x = -Math.PI / 2; g.add(luz);
        // carinha
        const olhos = [-1, 1].map((s) => { const e = new THREE.Group(); e.add(malha(new THREE.SphereGeometry(.19, 32, 24), lustro('#fffdf6'))); const p = malha(new THREE.SphereGeometry(.1, 24, 18), lustro('#15101f'), 0, 0, .12); p.add(malha(new THREE.SphereGeometry(.03, 12, 10), chapado('#fff'), -.03, .045, .085)); e.add(p); e.position.set(s * .25, .4, .88); e.pupila = p; g.add(e); return e; });
        const f = new THREE.Shape(); f.moveTo(-.3, .05); f.quadraticCurveTo(0, -.03, .3, .05); f.quadraticCurveTo(.25, -.26, 0, -.28); f.quadraticCurveTo(-.25, -.26, -.3, .05);
        const boca = new THREE.Group(); boca.add(malha(chapa(f, .02, .02), lustro('#4a0d2b'))); const li = malha(new THREE.SphereGeometry(.13, 24, 14), lustro('#ff5f8f'), 0, -.19, .035); li.scale.set(1.1, .5, .3); boca.add(li);
        boca.position.set(0, .13, .845); boca.rotation.x = .33; g.add(boca);
        [-1, 1].forEach((s) => { const b = malha(new THREE.CircleGeometry(.075, 24), new THREE.MeshBasicMaterial({ color: tinta('#ff7a59'), transparent: true, opacity: .55 }), s * .47, .2, .79); b.rotation.set(.3, s * .5, 0); g.add(b); });
        return Object.assign(g, { olhos, boca });
    }
    function fazerCoroa() {
        const g = new THREE.Group(), o = ouro({ side: THREE.DoubleSide }), n = 7;
        g.add(malha(new THREE.CylinderGeometry(.5, .46, .2, 48, 1, true), o));
        const a1 = malha(new THREE.TorusGeometry(.465, .035, 10, 48), o, 0, -.1, 0); a1.rotation.x = Math.PI / 2; g.add(a1);
        for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2 + Math.PI / 2; const p = malha(new THREE.ConeGeometry(.17, .38, 4), o, Math.cos(a) * .5, .26, Math.sin(a) * .5); p.scale.z = .35; p.rotation.y = Math.PI / 2 - a; g.add(p); g.add(malha(new THREE.SphereGeometry(.06, 16, 12), lustro(CORES[i % 5]), Math.cos(a) * .5, .48, Math.sin(a) * .5)); g.add(malha(new THREE.SphereGeometry(.048, 14, 10), lustro(CORES[(i + 1) % 5]), Math.cos(a + .45) * .49, 0, Math.sin(a + .45) * .49)); }
        return g;
    }
    function medalha(pessoas, raio, coroa) {
        const g = new THREE.Group();
        g.add(malha(new THREE.TorusGeometry(raio + .06, .1, 20, 96), ouro()));
        const lado = malha(new THREE.CylinderGeometry(raio + .06, raio + .06, .12, 80, 1, true), ouro()); lado.rotation.x = Math.PI / 2; g.add(lado);
        g.add(malha(new THREE.CircleGeometry(raio + .02, 80), new THREE.MeshBasicMaterial({ map: textura(rosto(pessoas, raio > .8 ? 1024 : 512)) }), 0, 0, .045));
        const v = malha(new THREE.CircleGeometry(raio + .02, 64), lustro('#7c3aed'), 0, 0, -.045); v.rotation.y = Math.PI; g.add(v);
        const nota = letras('♪', { cor: '#ffc83d', lado: '#5b1aa8', larg: raio * 1.1, alt: raio * 1.3, linhas: 1, camadas: 0 }); nota.rotation.y = Math.PI; nota.position.z = -.06; g.add(nota);
        if (coroa) { const c = fazerCoroa(); c.scale.setScalar(raio * .92); c.position.set(0, raio + .2 * raio, .02); c.rotation.x = .16; g.add(c); g.coroa = c; }
        return g;
    }
    function letras(txt, { cor = '#ffffff', lado = '#3b0f78', larg = 2.4, alt = .5, linhas = 2, camadas = 9 } = {}) {
        const [, x] = folha(1024, 16), g = new THREE.Group(); let tam = 220, ls;
        const quebra = () => { x.font = `400 ${tam}px ${FONTE}`; const out = []; let at = ''; for (const p of txt.split(/\s+/)) { const j = at ? `${at} ${p}` : p; if (at && x.measureText(j).width > 980) { out.push(at); at = p; } else at = j; } out.push(at); return out; };
        do { tam -= 6; ls = quebra(); } while (tam > 40 && (ls.length > linhas || ls.some((v) => x.measureText(v).width > 980) || ls.length * tam * 1.12 > 490));
        ls = ls.map((v) => cortar(x, v, 980));
        const w = Math.min(1024, Math.max(...ls.map((v) => x.measureText(v).width)) + 44), h = Math.min(512, ls.length * tam * 1.14 + 30), corpo = x.font;
        const pinta = (k) => { const [d, y] = folha(Math.ceil(w), Math.ceil(h)); y.font = corpo; y.textAlign = 'center'; y.textBaseline = 'middle'; y.fillStyle = k; ls.forEach((v, i) => y.fillText(v, w / 2, h / 2 + (i - (ls.length - 1) / 2) * tam * 1.12 + tam * .04)); return textura(d); };
        const e = Math.min(larg / w, alt * ls.length / h, larg / 560), geo = new THREE.PlaneGeometry(w * e, h * e);
        if (camadas) { const ml = new THREE.MeshBasicMaterial({ map: pinta(lado), alphaTest: .45, side: THREE.DoubleSide }); for (let i = 1; i <= camadas; i++) g.add(malha(geo, ml, 0, 0, -i * .016)); }
        const frente = malha(geo, new THREE.MeshBasicMaterial({ map: pinta(cor), transparent: true, depthWrite: false }), 0, 0, .002); frente.renderOrder = 5; g.add(frente);
        return g;
    }
    /** Plaquinha de música: título grande e artista embaixo. */
    function plaquinha(m, cor, letra) {
        const g = new THREE.Group(), [c, x] = folha(1024, 176), l = 2.2, a = .35;
        x.textAlign = 'left'; x.textBaseline = 'middle'; x.fillStyle = letra;
        let t = 84; do { t -= 4; x.font = `400 ${t}px ${FONTE}`; } while (x.measureText(m.t).width > 830 && t > 50);
        x.fillText(cortar(x, m.t, 830), 150, m.a ? 62 : 90);
        if (m.a) { x.globalAlpha = .85; x.font = TEXTO.replace('{t}', 42); x.fillText(cortar(x, m.a, 830), 150, 130); x.globalAlpha = 1; }
        x.font = `400 104px ${FONTE}`; x.textAlign = 'center'; x.fillText('♪', 76, 92);
        g.add(malha(chapa(retangulo(l, a, .15), .2, .03), lustro(cor), 0, 0, -.1));
        const f = malha(new THREE.PlaneGeometry(l - .06, (l - .06) * 176 / 1024 * .97), new THREE.MeshBasicMaterial({ map: textura(c), transparent: true, depthWrite: false }), 0, 0, .136); f.renderOrder = 6; g.add(f);
        return g;
    }
    const estrela = () => { const s = new THREE.Shape(); for (let i = 0; i < 10; i++) { const r = i % 2 ? .13 : .29, a = i * Math.PI / 5 + Math.PI / 2; s[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); } return chapa(s, .06, .03); };
    function disco(cor) { const g = new THREE.Group(), d = malha(new THREE.CylinderGeometry(.42, .42, .04, 56), new THREE.MeshStandardMaterial({ color: tinta('#16121f'), roughness: .3, metalness: .3 })); d.rotation.x = Math.PI / 2; g.add(d); [.36, .3, .24].forEach((r) => g.add(malha(new THREE.TorusGeometry(r, .006, 6, 56), new THREE.MeshStandardMaterial({ color: tinta('#4a4460'), roughness: .3 }), 0, 0, .021))); [1, -1].forEach((s) => { const c = malha(new THREE.CircleGeometry(.16, 40), lustro(cor), 0, 0, s * .023); if (s < 0) c.rotation.y = Math.PI; g.add(c); }); return g; }
    function nota3d(cor) { const g = new THREE.Group(), m = lustro(cor); [-.2, .2].forEach((x) => { const b = malha(new THREE.SphereGeometry(.13, 24, 18), m, x, -.28, 0); b.scale.set(1.15, .85, .8); b.rotation.z = .35; g.add(b, malha(new THREE.CylinderGeometry(.03, .03, .6, 12), m, x + .12, .02, 0)); }); const t = malha(new THREE.BoxGeometry(.46, .12, .07), m, .12, .3, 0); t.rotation.z = .08; g.add(t); return g; }

    /** o = { campeoes:[{nome,pontos,acertos,img}], musicas:[{t,a}], podio:[{nome,pontos,lugar,img}], rodadas, data } */
    function montar3d(o) {
        preparar();
        if (cena) cena.traverse((m) => { if (m.geometry) m.geometry.dispose(); if (m.material) { if (m.material.map) m.material.map.dispose(); m.material.dispose(); } });
        cena = new THREE.Scene(); cena.environment = env;
        cena.add(new THREE.AmbientLight('#ffffff', .3));
        const sol = new THREE.DirectionalLight('#fff3dc', .75); sol.position.set(-3, 5, 6); cena.add(sol);
        const contra = new THREE.PointLight('#ffb35c', 0, 9); contra.position.set(0, .2, 1.4); cena.add(contra);
        const { F, paginas, total } = roteiro(o), T = frases(o), boom = F.foto - .75;
        const lista1 = F.paginas[0] ?? F.podio ?? F.fim, depois = F.cenas.length ? F.cenas[0].ini : lista1;

        // fundos: um círculo de cor cresce a cada cena, com raios girando
        const lista = [['#6d28d9', '#1c0750', 0], ['#ff2e88', '#6b0c4d', F.foto - .35], ...F.cenas.map((c, i) => [...FUNDOS[i % 4], c.ini]), ...F.paginas.map((t, i) => (i ? ['#0fa3c4', '#0b2f6b', t] : ['#7c3aed', '#25096b', t]))];
        if (F.podio) lista.push(['#ff8a00', '#8f1d3f', F.podio]);
        lista.push(['#6d28d9', '#160440', F.fim]);
        const discos = lista.map(([a, b, ini], i) => {
            const [c, x] = folha(512, 512), g = x.createRadialGradient(256, 220, 20, 256, 256, 262); g.addColorStop(0, a); g.addColorStop(1, b); x.fillStyle = g; x.fillRect(0, 0, 512, 512);
            x.translate(256, 256); x.fillStyle = 'rgba(255,255,255,.07)'; for (let k = 0; k < 18; k++) { x.rotate(Math.PI / 9); x.beginPath(); x.moveTo(0, 0); x.lineTo(-32, -380); x.lineTo(32, -380); x.fill(); }
            const m = malha(new THREE.CircleGeometry(7, 64), new THREE.MeshBasicMaterial({ map: textura(c) }), 0, 0, -5 + i * .02); m.ini = ini; cena.add(m); return m;
        });
        const [bc, bx] = folha(64, 64), bg = bx.createRadialGradient(32, 32, 0, 32, 32, 32); bg.addColorStop(0, 'rgba(255,255,255,.95)'); bg.addColorStop(.75, 'rgba(255,255,255,.5)'); bg.addColorStop(1, 'rgba(255,255,255,0)'); bx.fillStyle = bg; bx.fillRect(0, 0, 64, 64);
        const brilho = new THREE.CanvasTexture(bc);
        const bokeh = Array.from({ length: 24 }, (_, i) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: brilho, color: tinta(['#ffd98a', '#c9b3ff', '#ff9fcb', '#8feaff'][i % 4]), transparent: true, opacity: .1 + sorte(i, 9) * .2, depthWrite: false, blending: THREE.AdditiveBlending })); s.scale.setScalar(.2 + sorte(i, 3) * .7); s.d = { x: (sorte(i) - .5) * 6, y: (sorte(i, 2) - .5) * 8, z: -4 + sorte(i, 5) * 3, v: .1 + sorte(i, 7) * .25 }; cena.add(s); return s; });
        const N = 170, conf = new THREE.InstancedMesh(new THREE.BoxGeometry(.09, .055, .008), new THREE.MeshStandardMaterial({ roughness: .3, metalness: .1, side: THREE.DoubleSide }), N);
        for (let i = 0; i < N; i++) conf.setColorAt(i, tinta(CORES[i % CORES.length])); conf.frustumCulled = false; cena.add(conf); const D = new THREE.Object3D();
        const solto = [[nota3d('#ffc83d'), -1.42, 2.15, .3], [nota3d('#22e4ff'), 1.45, 1.75, -.5], [disco('#ff2e88'), 1.5, -1.1, -.2], [disco('#ffc83d'), -1.55, -1.75, -.4], [malha(estrela(), ouro()), -1.6, 1.0, -1.1], [malha(estrela(), lustro('#fff6df')), 1.62, .75, -1.1], [nota3d('#ff2e88'), 1.7, -2.6, 1.3], [malha(new THREE.SphereGeometry(.34, 40, 28), lustro('#8b5cf6', { metalness: .5 })), -1.8, -2.75, 1.5]].map(([m, x, y, z], i) => { m.d = { x, y, z, i }; cena.add(m); return m; });

        const trofeu = fazerTrofeu(); cena.add(trofeu);
        const [sc, sx] = folha(128, 128), sg = sx.createRadialGradient(64, 64, 0, 64, 64, 64); sg.addColorStop(0, 'rgba(0,0,0,.55)'); sg.addColorStop(1, 'rgba(0,0,0,0)'); sx.fillStyle = sg; sx.fillRect(0, 0, 128, 128);
        const sombra = malha(new THREE.PlaneGeometry(3, .9), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }), 0, -2.1, -.4); cena.add(sombra);
        const med = medalha(o.campeoes.slice(0, 3), 1, true); cena.add(med);

        const textos = [], texto = (ini, fim, y, g, giro = 0) => { g.d = { ini, fim, y, giro }; cena.add(g); textos.push(g); };
        texto(.45, F.foto - .15, 2.05, letras('Quem ganhou o', { alt: .4, larg: 2.1, linhas: 1 }));
        texto(.8, F.foto - .15, 1.45, letras(T.jogo, { cor: '#ffc83d', larg: 2.2, alt: .5, linhas: 1 }));
        texto(F.foto + .75, depois - .1, -1.12, letras(T.nomes, { cor: '#ffc83d', lado: '#6b0c3d', larg: 2.2, alt: .58, linhas: 2, camadas: 13 }), -.04);
        texto(F.foto + 1.2, depois - .1, -1.68, letras(T.lugar, { lado: '#6b0c3d', larg: 2.1, alt: .36, linhas: 1, camadas: 7 }));
        texto(F.foto + 1.5, depois - .1, -2.03, letras(T.pontos, { lado: '#6b0c3d', larg: 1.7, alt: .34, linhas: 1, camadas: 7 }));
        const pal = [['#ff2e88', '#fff'], ['#ffc83d', '#2a0a4d'], ['#22c5e8', '#05263a'], ['#fff6df', '#3b0f78'], ['#2df5b0', '#05332a']], placas = [];
        // Karaokê: a música em cima e, embaixo, as fotos que tiraram durante ela
        const quadros = [];
        F.cenas.forEach((c, k) => {
            const b = plaquinha(c.musica, ...pal[(k * 2 + 1) % 5]); b.d = { ini: c.ini + .1, fim: c.fim - .1, y: 1.3, i: k }; cena.add(b); placas.push(b);
            c.telas.forEach((s) => vagas(s.fotos.length, 2.52, 3.16).forEach((v, i) => {
                const g = new THREE.Group(), mapa = textura(moldura(s.fotos[i], v, v.w > 1.4 ? 560 : v.w > 1.15 ? 400 : 288));
                g.add(malha(chapa(retangulo(v.w - .02, v.h - .02, .05), .05, .012), lustro('#f3ecff'), 0, 0, -.065));
                const f = malha(new THREE.PlaneGeometry(v.w, v.h), new THREE.MeshBasicMaterial({ map: mapa, transparent: true, depthWrite: false }), 0, 0, .006); f.renderOrder = 6; g.add(f);
                g.d = { ...v, y: v.y - .74, ini: s.ini + i * .09, fim: s.fim, i }; cena.add(g); quadros.push(g); if (R.initTexture) R.initTexture(mapa);
            }));
        });
        paginas.forEach((p, k) => {
            const ini = F.paginas[k], fim = F.paginas[k + 1] ?? F.podio ?? F.fim;
            texto(ini + .2, fim - .1, .3, letras(k ? 'E mais estas' : T.acertos, { larg: 2.2, alt: .42, linhas: 1, camadas: 8 }));
            p.forEach((m, i) => { const b = plaquinha(m, ...pal[(i + k * 2) % 5]); b.d = { ini: ini + .55 + i * .34, fim: fim - .1, y: -.2 - i * .43, i }; cena.add(b); placas.push(b); });
        });
        // pódio: três degraus sobem com a foto de cada pessoa
        const degraus = [];
        if (F.podio) {
            texto(F.podio + .2, F.fim - .1, 1.92, letras('O pódio', { larg: 2, alt: .5, linhas: 1, camadas: 9, lado: '#7a1a10' }));
            const lugar = [[0, 1.45, .5], [-.86, .98, .36], [.86, .72, .36]], metal = ['#ffcf3d', '#dfe3f5', '#e08e4d'];
            o.podio.slice(0, 3).forEach((p, i) => {
                const [x, h0, r] = lugar[i], h = p.lugar === 1 ? 1.45 : h0, g = new THREE.Group(), l = .8;
                g.add(malha(chapa(retangulo(l, h, .06), .55, .025), new THREE.MeshStandardMaterial({ color: tinta(metal[p.lugar - 1] || metal[2]), metalness: .25, roughness: .3 }), 0, h / 2, -.3));
                const n = letras(`${p.lugar}º`, { cor: '#2a0a4d', larg: .6, alt: .44, linhas: 1, camadas: 0 }); n.position.set(0, h - .32, .29); g.add(n);
                const pt = letras(String(p.pontos), { cor: '#2a0a4d', larg: .62, alt: .2, linhas: 1, camadas: 0 }); pt.position.set(0, h - .62, .29); g.add(pt);
                const nm = letras(curto(p.nome), { larg: .84, alt: .24, linhas: 1, camadas: 5, lado: '#7a1a10' }); nm.position.set(0, h + .2, .2); g.add(nm);
                const m = medalha([p], r, p.lugar === 1); m.position.set(0, h + .42 + r, 0); g.add(m); g.med = m;
                g.d = { ini: F.podio + [1.15, .75, .35][i], x, h }; cena.add(g); degraus.push(g);
            });
        }
        texto(F.fim + .3, total + 9, 1.9, letras(T.jogo, { cor: '#ffc83d', larg: 2.2, alt: .52, linhas: 1, camadas: 12 }));
        texto(F.fim + .8, total + 9, -1.5, letras(T.convite, { larg: 2.1, alt: .33, linhas: 2, camadas: 8 }));
        if (o.data) texto(F.fim + 1.2, total + 9, -2.05, letras(o.data, { larg: 1.9, alt: .22, linhas: 1, camadas: 4 }));

        // medalha: [tempo, x, y, z, giroX, giroY, giroZ, tamanho]
        const P2 = Math.PI * 2, alto = [0, 1.55, 0, 0, P2 * 2, 0, .62], cheio = [0, .52, .4, 0, P2 * 2, 0, 1.02];
        const chave = [[boom, 0, -.5, -.1, -1, 0, 0, .1], [F.foto + .6, ...cheio]];
        chave.push([depois - .15, ...cheio]);
        if (F.cenas.length) { const topo = [0, 2.08, 0, 0, P2 * 2, 0, .36]; chave.push([depois + .5, ...topo], [lista1 - .1, ...topo]); }
        if (F.paginas.length) { chave.push([lista1 + .5, ...alto]); const s = F.podio ?? F.fim; chave.push([s - .1, ...alto], [s + .45, 0, 3.6, -1, 0, P2 * 3, 0, .3]); } else chave.push([lista1 + .45, 0, 3.6, -1, 0, P2 * 3, 0, .3]);
        const pose = (t) => { if (t <= chave[0][0]) return chave[0].slice(1); for (let i = 1; i < chave.length; i++) if (t < chave[i][0]) { const a = chave[i - 1], b = chave[i], q0 = (t - a[0]) / (b[0] - a[0]), q = i === 1 ? 1 - (1 - q0) ** 3 : suave(q0); return a.slice(1).map((v, k) => v + (b[k + 1] - v) * q); } return chave[chave.length - 1].slice(1); };

        function pintar(t) {
            const passo = Math.floor(t * 12) / 12, tremor = t > boom && t < boom + .4 ? (1 - (t - boom) / .4) * .07 : 0;
            cam.position.set(Math.sin(t * .55) * .5 + Math.sin(t * 60) * tremor, .15 + Math.sin(t * .4) * .16 + Math.cos(t * 71) * tremor, 9.1 - suave(t / 2) * .35 + Math.sin(t * .3) * .2); cam.lookAt(0, .05, 0);
            discos.forEach((d, i) => { d.visible = !i || t >= d.ini - .02; d.scale.setScalar(!i ? 1 : Math.max(.001, 1 - (1 - lim((t - d.ini) / .6)) ** 3)); d.rotation.z = t * .12 * (i % 2 ? 1 : -1); });
            bokeh.forEach((s, i) => { const e = s.d; s.position.set(e.x + Math.sin(t * .4 + i) * .25, ((e.y + 4 + t * e.v) % 8) - 4, e.z); });
            for (let i = 0; i < N; i++) {
                const a = sorte(i) * 6.283, f = 1.6 + sorte(i, 2) * 3.2, dt = t - boom; let x, y, z;
                if (dt > 0 && dt < 2.6 && i % 5 < 3) { x = Math.cos(a) * f * .55 * (1 - Math.exp(-dt * 2)); y = -.4 + (3 + sorte(i, 3) * 4.2) * dt * .82 - 2.4 * dt * dt; z = Math.sin(a) * f * .5 * (1 - Math.exp(-dt * 2)) + .4; }
                else { x = (sorte(i, 4) - .5) * 5.4 + Math.sin(t * 1.3 + i) * .2; y = 3.6 - ((sorte(i, 5) * 7.2 + t * (.55 + sorte(i, 6) * .5)) % 7.2); z = -2.6 + sorte(i, 7) * 3.4; if (t < boom) y = 20; }
                D.position.set(x, y, z); D.rotation.set(t * 3 + i, t * 2.1 + i * 2, i); D.updateMatrix(); conf.setMatrixAt(i, D.matrix);
            }
            conf.instanceMatrix.needsUpdate = true;
            solto.forEach((m) => { const e = m.d, q = pulo((t - .15 - e.i * .09) * 1.6); m.position.set(e.x * (1 + (1 - q) * 1.6), e.y + Math.sin(t * .9 + e.i * 1.7) * .13, e.z); m.rotation.set(Math.sin(t * .7 + e.i) * .3, Math.sin(t * .8 + e.i) * .8, Math.sin(t * .5 + e.i * 2) * .3); m.scale.setScalar(Math.max(.001, e.z > 1 && F.cenas.length ? q * (1 - suave((t - depois) * 3) + suave((t - lista1) * 3)) : q)); });

            // troféu: entra quicando, segura o riso, estoura e desce; volta feliz no final
            const volta = t >= F.fim - .05, tl = volta ? t - F.fim : t, entra = quica(tl / .85), sai = !volta && t > F.foto + .05 ? suave((t - F.foto - .05) / .6) : 0;
            trofeu.visible = sombra.visible = volta || sai < 1;
            const riso = Math.sin(passo * 17) * .025, prende = !volta && t > boom - .5 && t < boom ? (t - boom + .5) * .16 : 0, ap = !volta && t > boom ? Math.exp(-(t - boom) * 5) * Math.sin((t - boom) * 22) * .2 : 0, tam = volta ? .95 : 1;
            trofeu.position.set(0, (volta ? -.1 : -.75) + (1 - entra) * 4.6 - sai * 3.8, 0); trofeu.scale.set((1 + prende + ap * .5) * tam, (1 - prende * 1.2 - ap + riso) * tam, (1 + prende) * tam);
            trofeu.rotation.set(.12, Math.sin(passo * 2.2) * .2, Math.sin(passo * 6) * .045);
            sombra.position.y = volta ? -1.35 : -2.02; sombra.scale.setScalar(.35 + entra * .65); sombra.material.opacity = entra * (1 - sai);
            const olha = Math.sin(passo * 1.9) * .05; trofeu.olhos.forEach((e) => { e.pupila.position.set(olha, prende ? .06 : .01 + Math.sin(passo * 1.3) * .025, .115); e.scale.y = Math.sin(t * 2.3) > .985 || prende > .02 ? .2 : 1; });
            trofeu.boca.scale.set(1 - prende * 3, prende ? .35 : 1 + Math.abs(riso) * 6, 1);
            contra.intensity = t > boom && !volta ? Math.max(0, 5 * Math.exp(-(t - boom) * 1.1)) : 0;

            const p = pose(t), calma = lim((t - F.foto - .5) / .8); med.visible = t > boom + .02 && t < chave[chave.length - 1][0];
            med.position.set(p[0], p[1] + Math.sin(t * 1.1) * .045 * calma, p[2]); med.rotation.set(p[3] + Math.sin(t * .9) * .06 * calma, p[4] + Math.sin(t * 1.15) * .3 * calma, p[5] + Math.sin(t * .8) * .03 * calma); med.scale.setScalar(p[6]);
            if (med.coroa) { const c = quica((t - F.foto - .55) / .7); med.coroa.visible = t > F.foto + .55; med.coroa.position.y = 1.2 + (1 - c) * 2.2; }
            degraus.forEach((g, i) => { const q = pulo((t - g.d.ini) * 1.7), s = 1 - suave((t - F.fim + .12) * 7); g.visible = t > g.d.ini && s > .01; g.position.set(g.d.x, -2.45 - (1 - q) * 2.6, .3); g.scale.setScalar(Math.max(.001, s)); g.med.rotation.y = (1 - lim((t - g.d.ini) / .9)) ** 2 * Math.PI * 4 + Math.sin(t * 1.2 + i) * .25; });
            textos.forEach((g) => { const e = g.d, q = pulo((t - e.ini) * 2.3), s = 1 - suave((t - e.fim + .12) * 7); g.visible = t > e.ini && s > .01; g.position.set(0, e.y, 1 + (1 - lim((t - e.ini) * 3)) * 2.2); g.rotation.set((1 - q) * -.9, Math.sin(t * 1.4) * .11, e.giro + (1 - q) * .2); g.scale.setScalar(Math.max(.001, q * s)); });
            placas.forEach((g) => { const e = g.d, q = quica((t - e.ini) / .7), s = 1 - suave((t - e.fim + .12) * 7); g.visible = t > e.ini && s > .01; g.position.set((e.i % 2 ? .04 : -.04), e.y + (1 - q) * 3.4, .75); g.rotation.set(0, Math.sin(t * 1.3 + e.i * .5) * .12, (1 - q) * (e.i % 2 ? .6 : -.6) + (e.i % 2 ? .015 : -.015)); g.scale.setScalar(Math.max(.001, s)); });
            quadros.forEach((g) => { const e = g.d, q = pulo((t - e.ini) * 2), s = 1 - suave((t - e.fim + .16) * 7); g.visible = t > e.ini && s > .01; g.position.set(e.x + (1 - q) * (e.i % 2 ? 2.4 : -2.4), e.y - (1 - q) * 1.6 + Math.sin(t * 1.2 + e.i) * .012, .95); g.rotation.set(0, Math.sin(t * 1.1 + e.i * .7) * .07, e.giro + (1 - q) * (e.i % 2 ? .9 : -.9)); g.scale.setScalar(Math.max(.001, q * s)); });
            R.render(cena, cam);
        }
        return { tela: R.domElement, total, boom, pintar, melhor: F.foto + 2.6 };
    }

    /* ================= desenho em camadas, para celular sem 3D ================= */
    function montar2d(o) {
        const [tela, x] = folha(L, A), { F, paginas, total } = roteiro(o), T = frases(o), cara = rosto(o.campeoes.slice(0, 3), 512), caras = o.podio.slice(0, 3).map((p) => rosto([p], 256));
        const fundo = (a, b, t) => { const g = x.createRadialGradient(L / 2, 520, 40, L / 2, A / 2, 900); g.addColorStop(0, a); g.addColorStop(1, b); x.fillStyle = g; x.fillRect(0, 0, L, A); x.save(); x.translate(L / 2, 520); x.rotate(t * .15); x.fillStyle = 'rgba(255,255,255,.07)'; for (let k = 0; k < 18; k++) { x.rotate(Math.PI / 9); x.beginPath(); x.moveTo(0, 0); x.lineTo(-90, -1100); x.lineTo(90, -1100); x.fill(); } x.restore(); };
        const escreve = (txt, y, tam, cor, q, max = 640) => { if (q <= 0) return; const k = pulo(q); do { x.font = `400 ${tam}px ${FONTE}`; tam -= 3; } while (x.measureText(txt).width > max && tam > 28); x.save(); x.translate(L / 2, y); x.scale(k, k); x.textAlign = 'center'; x.textBaseline = 'middle'; const s = cortar(x, txt, max); x.fillStyle = '#2a0a4d'; x.fillText(s, 0, 6); x.fillStyle = cor; x.fillText(s, 0, 0); x.restore(); };
        const roda = (im, cx, cy, r, q) => { if (q <= 0) return; x.save(); x.translate(cx, cy); const k = pulo(q); x.scale(k * Math.max(.05, Math.abs(Math.cos((1 - lim(q)) * 9))), k); x.fillStyle = '#ffc83d'; x.beginPath(); x.arc(0, 0, r + r * .09, 0, 7); x.fill(); x.beginPath(); x.arc(0, 0, r, 0, 7); x.clip(); x.drawImage(im, -r, -r, r * 2, r * 2); x.restore(); };
        const confete = (t) => { for (let i = 0; i < 70; i++) { const y = (sorte(i) * 1360 + t * (150 + sorte(i, 2) * 170)) % 1360 - 40; x.save(); x.translate(sorte(i, 3) * L + Math.sin(t * 2 + i) * 26, y); x.rotate(t * 3 + i); x.scale(1, Math.cos(t * 5 + i)); x.fillStyle = CORES[i % CORES.length]; x.fillRect(-9, -6, 18, 12); x.restore(); } };
        const emoji = (e, y, tam, q, t) => { if (q <= 0) return; x.save(); x.translate(L / 2, y - Math.abs(Math.sin(t * 5)) * 18); x.rotate(Math.sin(t * 5) * .06); x.scale(pulo(q), pulo(q)); x.font = `${tam}px serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#fff'; x.fillText(e, 0, 0); x.restore(); };
        const pal = ['#ff2e88', '#ffc83d', '#22c5e8', '#fff6df', '#2df5b0'];
        const albuns = F.cenas.map((c) => c.telas.map((s) => vagas(s.fotos.length, 640, 860).map((v, i) => ({ ...v, im: moldura(s.fotos[i], v, Math.round(v.w)) }))));
        function pintar(t) {
            x.globalAlpha = 1;
            if (t < F.foto - .4) { fundo('#6d28d9', '#1c0750', t); emoji('🏆', 760, 360, t * 2, t); escreve('Quem ganhou o', 300, 76, '#fff', (t - .4) * 2); escreve(T.jogo, 400, 96, '#ffc83d', (t - .8) * 2); return; }
            const lista1 = F.paginas[0] ?? F.podio ?? F.fim, depois = F.cenas.length ? F.cenas[0].ini : lista1;
            if (t < depois) { const u = t - F.foto + .4; fundo('#ff2e88', '#6b0c4d', t); confete(t); roda(cara, L / 2, 520, 250, u * 1.4); emoji('👑', 215, 150, (u - .8) * 2, 0); escreve(T.nomes, 890, 108, '#ffc83d', (u - .9) * 2); escreve(T.lugar, 1000, 62, '#fff', (u - 1.3) * 2); escreve(T.pontos, 1080, 56, '#fff', (u - 1.6) * 2); return; }
            const n = F.cenas.findIndex((c) => t < c.fim);
            if (n >= 0) {
                const c = F.cenas[n], u = t - c.ini, s = c.telas.findIndex((f) => t < f.fim), tela = c.telas[Math.max(0, s)]; fundo(...FUNDOS[n % 4], t); confete(t); roda(cara, L / 2, 120, 84, 1);
                escreve(c.musica.t, 262, 64, '#ffc83d', u * 2.2); if (c.musica.a) escreve(c.musica.a, 326, 34, '#fff', (u - .15) * 2.2);
                albuns[n][Math.max(0, s)].forEach((v, i) => { const q = pulo((t - tela.ini - i * .09) * 2) * (1 - suave((t - tela.fim + .16) * 7)); if (t < tela.ini + i * .09 || q <= .01) return; x.save(); x.translate(L / 2 + v.x, 805 - v.y); x.rotate(v.giro); x.scale(q, q); x.drawImage(v.im, -v.w / 2, -v.h / 2, v.w, v.h); x.restore(); });
                return;
            }
            const k = F.paginas.reduce((a, ini, i) => (t >= ini ? i : a), -1);
            if (k >= 0 && t < (F.paginas[k + 1] ?? F.podio ?? F.fim)) {
                const u = t - F.paginas[k]; fundo('#7c3aed', '#25096b', t); roda(cara, L / 2, 240, 150, 1); escreve(k ? 'E mais estas' : T.acertos, 480, 66, '#fff', u * 2);
                paginas[k].forEach((m, i) => { const q = (u - .5 - i * .34) * 2.2; if (q <= 0) return; const y = 600 + i * 122; x.save(); x.translate((1 - pulo(q)) * (i % 2 ? 700 : -700), 0); x.fillStyle = pal[i]; x.beginPath(); if (x.roundRect) x.roundRect(45, y - 50, 630, 104, 30); else x.rect(45, y - 50, 630, 104); x.fill(); x.fillStyle = i ? '#2a0a4d' : '#fff'; x.textAlign = 'left'; x.textBaseline = 'middle'; x.font = `400 42px ${FONTE}`; x.fillText(cortar(x, m.t, 570), 76, y - 16); x.font = TEXTO.replace('{t}', 26); x.fillText(cortar(x, m.a, 570), 76, y + 26); x.restore(); });
                confete(t); return;
            }
            if (F.podio && t < F.fim) { const u = t - F.podio; fundo('#ff8a00', '#8f1d3f', t); escreve('O pódio', 200, 110, '#ffc83d', u * 2); [[360, 480, 115], [135, 330, 85], [585, 250, 85]].forEach(([cx, h0, r], i) => { const p = o.podio[i]; if (!p) return; const h = p.lugar === 1 ? 480 : h0; const q = pulo((u - [1.1, .7, .3][i]) * 1.6), y = A - h * Math.max(0, q); if (q <= 0) return; x.fillStyle = ['#ffbe2e', '#dfe3f5', '#e08e4d'][p.lugar - 1] || '#e08e4d'; x.fillRect(cx - 105, y, 210, h + 40); x.fillStyle = '#2a0a4d'; x.textAlign = 'center'; x.font = `400 70px ${FONTE}`; x.fillText(`${p.lugar}º`, cx, y + 60); x.font = `400 38px ${FONTE}`; x.fillText(p.pontos, cx, y + 120); x.fillStyle = '#fff'; x.fillText(cortar(x, curto(p.nome), 205), cx, y - 22); roda(caras[i], cx, y - 62 - r * 1.1, r, 1); }); confete(t); return; }
            const u = t - F.fim; fundo('#6d28d9', '#160440', t); emoji('🏆', 640, 340, u * 2, t); escreve(T.jogo, 300, 96, '#ffc83d', (u - .3) * 2); escreve(T.convite, 960, 60, '#fff', (u - .8) * 2); if (o.data) escreve(o.data, 1070, 40, '#fff', (u - 1.2) * 2); confete(t);
        }
        return { tela, total, boom: F.foto - .4, pintar, melhor: F.foto + 2.6 };
    }
    let sem3d = false;
    function montar(o) {
        if (window.THREE && !sem3d) { try { const m = montar3d(o); m.pintar(.01); return m; } catch (e) { console.warn(e); sem3d = true; montar.erro = e; } }
        return montar2d(o);
    }
    return { montar, montar2d };
})();
