/**
 * Vídeo de quem ganhar o Karaokê, no celular.
 * Quem está em primeiro no placar recebe da TV as suas músicas e as fotos que tiraram nelas.
 * Tudo fica neste celular, então o vídeo também sai depois de recarregar a página ou de desligar a TV.
 */
window.KaraokeNoite = (function () {
    'use strict';
    const U = window.KaraokeUtil, C = window.KaraokeCofre, V = window.VideoCampeao;
    const VALE = 72 * 60 * 60 * 1000, NOITE = 20 * 60 * 60 * 1000;
    const $ = (id) => document.getElementById(id);
    let cofre, ref, player, participantes, eu, placar = null, espera = 0, correndo = null;
    let musicas = new Map(), fotos = new Map(), estado = { lider: false, fechada: false, podio: [], pontos: 0, nome: '' };

    async function ligar(o) {
        if (ref || !C || !V || !C.serve()) return;
        ({ ref, player, participantes } = o);
        eu = U.scoreKey(player.name);
        cofre = C.abrir('karaoke-noite-cel-' + (U.roomId() || 'principal'));
        const agora = Date.now(), velhas = [];
        (await cofre.tudo()).forEach(([k, v]) => {
            if (k === 'estado') { if (v) estado = v; } else if (!v || agora - v.quando > VALE) velhas.push(k);
            else if (k.startsWith('m|')) musicas.set(k.slice(2), v); else fotos.set(k.slice(2), v);
        });
        // Outra pessoa entrou neste celular: as fotos eram de quem saiu.
        if (estado.nome && estado.nome !== eu) { musicas.clear(); fotos.clear(); estado = { lider: false, fechada: false, podio: [], pontos: 0, nome: '' }; await cofre.limpar(); } else if (velhas.length) cofre.tirar(velhas);
        $('clipeBtn').addEventListener('click', () => V.abrir(preparar));
        ref.child('scores').on('value', (s) => verPlacar(s.val()));
        document.addEventListener('visibilitychange', () => { if (!document.hidden) agendar(1500); });
        mostrar();
    }

    function salvar() { estado.nome = eu; cofre.por('estado', estado); }
    function verPlacar(p) {
        placar = p;
        const linhas = U.scoreRows(p);
        if (!linhas.length) {
            // Reset na TV: a noite acabou. Quem estava em primeiro continua podendo fazer o vídeo.
            if (musicas.size && estado.lider && !estado.fechada) { estado.fechada = true; salvar(); }
        } else {
            const minha = linhas.find((r) => U.scoreKey(r.name) === eu);
            const lider = !!minha && minha.points > 0 && minha.points === linhas[0].points;
            if (lider) {
                const gente = participantes() || {}, rosto = (n) => { const k = U.scoreKey(n); if (k === eu) return player.photo || null; const id = Object.keys(gente).find((i) => U.scoreKey(gente[i].name) === k); return (id && U.safeDataImage(gente[id].photo)) || null; };
                const antes = Object.fromEntries((estado.podio || []).map((x) => [x.nome, x.foto]));
                estado = { ...estado, lider: true, pontos: minha.points, podio: linhas.filter((r) => r.points > 0).slice(0, 3).map((r) => ({ nome: r.name, pontos: r.points, lugar: 1 + linhas.filter((x) => x.points > r.points).length, foto: rosto(r.name) || antes[r.name] || null })) };
                salvar(); agendar(4000);
            } else if (!estado.fechada && estado.lider) { estado.lider = false; salvar(); }
        }
        mostrar();
    }
    const naFrente = () => { const l = U.scoreRows(placar); return !!l.length && l[0].points > 0 && l.some((r) => r.points === l[0].points && U.scoreKey(r.name) === eu); };
    function mostrar() {
        const pode = estado.lider && musicas.size > 0, n = musicas.size;
        $('clipeCard').hidden = !pode;
        if (!pode) return;
        const m = n === 1 ? 'a sua música' : 'as suas ' + n + ' músicas';
        $('clipeTexto').textContent = estado.fechada ? '🏆 Você ganhou o último Karaokê! Leve o vídeo com ' + m + '.' : '🏆 Você está em primeiro! Faça o vídeo com ' + m + ' e as fotos.';
    }

    /* ---------- buscar na TV ---------- */
    function agendar(ms) {
        clearTimeout(espera);
        espera = setTimeout(() => { if (naFrente() && !document.hidden) buscar(); }, ms);
    }
    /** Pede só o que falta. Termina quando chega tudo, ou quando a TV fica 8 segundos sem responder. */
    function buscar(avisar) {
        if (correndo) { correndo.avisar = avisar || correndo.avisar; return correndo.fim; }
        const eu1 = { avisar }; correndo = eu1;
        eu1.fim = (async () => {
            const no = ref.child('clipe/' + player.id), escutas = [];
            let chegou = false;
            try {
                const { minha, pub } = await C.par();
                await no.remove();
                await new Promise((acabou) => {
                    let relogio = 0;
                    const vivo = () => { clearTimeout(relogio); relogio = setTimeout(acabou, 8000); };
                    const ouvir = (r, ev, f) => { const cb = r.on(ev, f, acabou); escutas.push(() => r.off(ev, cb)); };
                    ouvir(no.child('tv'), 'child_added', (tv) => {
                        const v = tv.val() || {};
                        if (!v.pub) return;
                        const cifra = C.juntar(minha, v.pub); let lidos = 0;
                        ouvir(no.child('tv/' + tv.key + '/p'), 'child_added', async (s) => {
                            vivo();
                            try { await receber(await C.ler(await cifra, s.val())); chegou = true; } catch (e) { console.warn(e); }
                            s.ref.remove(); lidos += 1;
                            if (eu1.avisar && v.total > 2) eu1.avisar('Buscando as fotos na TV: ' + lidos + ' de ' + v.total);
                            if (lidos >= v.total) acabou();
                        });
                    });
                    vivo();
                    no.onDisconnect().remove();
                    no.set({ pub, nome: player.name, tem: [...fotos.keys()].join(' ') });
                });
            } catch (e) { console.warn('vídeo do karaokê', e); }
            escutas.forEach((f) => f());
            no.remove().catch(() => {});
            correndo = null; mostrar();
            return chegou;
        })();
        return eu1.fim;
    }
    async function receber(p) {
        if (p.musicas) {
            if (!p.musicas.length) return;
            // Noite nova: sai o que era da anterior.
            const corte = estado.fechada ? Infinity : Date.now() - NOITE, vem = new Set(p.musicas.map((m) => m.id)), fora = [];
            musicas.forEach((m, id) => { if (!vem.has(id) && m.quando < corte) { musicas.delete(id); fora.push('m|' + id); fotos.forEach((f, k) => { if (f.m === id) { fotos.delete(k); fora.push('f|' + k); } }); } });
            if (fora.length) cofre.tirar(fora);
            if (estado.fechada) { estado.fechada = false; salvar(); }
            p.musicas.forEach((m) => { musicas.set(m.id, m); cofre.por('m|' + m.id, m); });
            return;
        }
        const img = U.safeDataImage(p.img);
        if (!img || !p.k) return;
        const f = { m: p.m, img, de: U.cleanName(p.de || ''), quando: Date.now() };
        fotos.set(p.k, f); cofre.por('f|' + p.k, f);
    }

    /* ---------- o que vai no vídeo ---------- */
    async function preparar(avisar) {
        avisar('Buscando as fotos na TV...');
        if (naFrente()) await buscar(avisar);
        avisar('Montando o vídeo...');
        const lista = [...musicas.values()].sort((a, b) => a.quando - b.quando);
        // A chave de cada foto cresce com o tempo: assim elas saem na ordem em que foram tiradas.
        const cenas = lista.map((m) => ({ t: m.t, a: m.a, fotos: [...fotos].filter(([, f]) => f.m === m.id).sort(([x], [y]) => (x < y ? -1 : 1)).map(([, f]) => ({ foto: f.img, de: f.de })) }));
        const n = lista.length, tem = cenas.some((c) => c.fotos.length);
        return {
            campeoes: [{ nome: player.name, pontos: estado.pontos, acertos: 0, foto: player.photo || null }],
            podio: estado.podio || [], cenas, musicas: [],
            jogo: 'Karaokê', convite: 'Na próxima, quero ouvir você!', arquivo: 'meu-karaoke', megas: 15,
            rotulo: tem ? 'E também cantou' : 'Cantou ' + n + (n === 1 ? ' música' : ' músicas'),
            data: new Date(n ? lista[n - 1].quando : Date.now()).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' })
        };
    }
    return { ligar, preparar };
})();
