// Duelo na TV: a dupla e a música podem ser escolhidas (na TV ou no celular) ou sorteadas.
// Os dois cantam revezando a vez e a plateia vota no celular em quem foi melhor.
(function () {
    'use strict';

    var U = window.KaraokeUtil;
    var CFG = window.KARAOKE;
    var SONGS = (window.KARAOKE_MUSICAS || []).filter(function (x) { return !x.n && !x.d; });   // só as mais conhecidas, que têm karaokê
    var DRAW_SECONDS = 8;
    var TURN_SECONDS = 20;
    var VOTE_SECONDS = 15;
    var RESULT_SECONDS = 8;
    var WIN_POINTS = 100;
    var LOSE_POINTS = 40;
    var TIE_POINTS = 70;

    var on = false;
    var phase = 'idle';      // idle | setup | searching | draw | singing | voting | result
    var duel = null;         // { id, a, b, song, videoId, title, turn }
    var lastPair = [];
    var timer = null;
    var phaseEndsAt = 0;
    var turnStartedAt = 0;
    var votes = {};
    var votesRef = null;
    var setupRef = null;
    var setupCb = null;
    var votesCb = null;
    var lastSurprise = 0;
    var searchSeq = 0;

    var $ = function (id) { return document.getElementById(id); };
    var TV = function () { return window.KaraokeTV; };
    var Modes = function () { return window.KaraokeModes; };

    function start() {
        on = true;
        lastPair = [];
        TV().ref().update({ mode: 'duel', duel: null });
        Modes().renderGameScores();
        bindSetupUi();
        enterSetup();
    }

    function stop() {
        on = false;
        clearInterval(timer);
        if (votesRef) votesRef.off('value', votesCb);
        stopSetupListener();
        TV().stopVideo();
        $('duelStage').hidden = true;
        $('duelBanner').hidden = true;
        phase = 'idle';
        duel = null;
    }

    function buttons() {
        var M = Modes();
        if (phase === 'setup') M.setButtons({ label: 'Começar duelo', icon: '▶' }, { label: 'Dupla surpresa', icon: '🎲' });
        else if (phase === 'draw') M.setButtons({ label: 'Começar agora', icon: '▶' }, { label: 'Voltar e trocar', icon: '↩' });
        else if (phase === 'singing') M.setButtons({ label: 'Trocar a vez', icon: '🔁' }, { label: 'Encerrar e votar', icon: '🗳' });
        else if (phase === 'voting') M.setButtons(null, { label: 'Fechar votação', icon: '✅' });
        else if (phase === 'searching') M.setButtons(null, null);
        else M.setButtons({ label: 'Novo duelo', icon: '⚔️' }, null);
    }

    function next() {
        if (!on) return;
        if (phase === 'setup') confirmSetup();
        else if (phase === 'draw') beginSinging();
        else if (phase === 'singing') swapTurn();
        else if (phase === 'result' || phase === 'idle') enterSetup();
    }

    function reveal() {
        if (!on) return;
        if (phase === 'setup') surprisePair();
        else if (phase === 'draw') backToSetup();
        else if (phase === 'singing') beginVoting();
        else if (phase === 'voting') finishVoting();
    }

    function videoEnded() {
        if (on && phase === 'singing') beginVoting();
    }

    function shuffle(a) {
        for (var i = a.length - 1; i > 0; i--) {
            var j = Math.floor(Math.random() * (i + 1));
            var t = a[i]; a[i] = a[j]; a[j] = t;
        }
        return a;
    }

    function person(id, p) {
        return { id: id, name: U.cleanName((p && p.name) || 'Alguém') || 'Alguém', photo: U.safeDataImage(p && p.photo) || null };
    }

    // ---------- Montar o duelo (escolher ou sortear) ----------
    function peopleNow() {
        var people = TV().participants() || {};
        return Object.keys(people).map(function (id) { return person(id, people[id]); });
    }

    function enterSetup(keep) {
        clearInterval(timer);
        TV().stopVideo();
        $('duelBanner').hidden = true;
        phase = 'setup';
        duel = {
            id: 'd' + Date.now().toString(36),
            a: keep ? keep.a : null,
            b: keep ? keep.b : null,
            song: keep ? keep.song : null,
            turn: 'a'
        };
        TV().ref().child('duel').set({
            id: duel.id, phase: 'setup',
            a: duel.a || null, b: duel.b || null, song: duel.song || null
        });
        listenSetup();
        buttons();
        renderSetup();
        var sig = peopleSig();
        timer = setInterval(function () {
            if (phase !== 'setup') return;
            var now = peopleSig();
            if (now !== sig) { sig = now; renderSetup(); }
        }, 1500);
    }

    function peopleSig() {
        return peopleNow().map(function (p) { return p.id + ':' + p.name; }).join('|');
    }

    function backToSetup() {
        var keep = duel ? { a: duel.a, b: duel.b, song: duel.song } : null;
        enterSetup(keep);
    }

    function listenSetup() {
        stopSetupListener();
        setupRef = TV().ref().child('duel');
        setupCb = setupRef.on('value', function (snap) {
            var d = snap.val();
            if (!on || phase !== 'setup' || !d || d.id !== duel.id) return;
            duel.a = d.a && d.a.id ? d.a : null;
            duel.b = d.b && d.b.id ? d.b : null;
            duel.song = d.song && d.song.videoId ? d.song : null;
            if (d.wantSurprise && d.wantSurprise !== lastSurprise) {
                lastSurprise = d.wantSurprise;
                surpriseSong();
            }
            renderSetup();
        });
    }

    function stopSetupListener() {
        if (setupRef) { setupRef.off('value', setupCb); setupRef = null; }
    }

    function setSide(k, p) {
        TV().ref().child('duel/' + k).set(p || null);
    }

    function pickPerson(p) {
        if (phase !== 'setup') return;
        if (duel.a && duel.a.id === p.id) { setSide('a', null); return; }
        if (duel.b && duel.b.id === p.id) { setSide('b', null); return; }
        if (!duel.a) setSide('a', p);
        else setSide('b', p);
    }

    function surprisePair() {
        var ids = peopleNow();
        if (ids.length < 2) {
            renderSetup('O Duelo precisa de pelo menos 2 celulares conectados. Peça para entrarem pelo QR.');
            return;
        }
        var pool = ids.length >= 4 ? ids.filter(function (p) { return lastPair.indexOf(p.id) === -1; }) : ids.slice();
        pool = shuffle(pool);
        TV().ref().child('duel').update({ a: pool[0], b: pool[1] });
    }

    function surpriseSong() {
        if (phase !== 'setup') return Promise.resolve(null);
        var song = SONGS[Math.floor(Math.random() * SONGS.length)];
        $('duelCount').textContent = 'Sorteando uma música...';
        return findKaraoke(song).then(function (video) {
            if (!video) {
                $('duelCount').textContent = 'Não achei o karaokê dessa. Tente de novo.';
                return null;
            }
            var chosen = { t: song.t, a: song.a, videoId: video.id, title: video.title };
            if (phase === 'setup') TV().ref().child('duel/song').set(chosen);
            return chosen;
        });
    }

    function confirmSetup() {
        if (phase !== 'setup') return;
        var all = peopleNow();
        if (!duel.a || !duel.b) {
            if (all.length < 2) {
                renderSetup('O Duelo precisa de pelo menos 2 celulares conectados. Peça para entrarem pelo QR.');
                return;
            }
            var rest = shuffle(all.filter(function (p) {
                return !(duel.a && duel.a.id === p.id) && !(duel.b && duel.b.id === p.id);
            }));
            if (!duel.a) duel.a = rest.shift();
            if (!duel.b) duel.b = rest.shift();
        }
        var go = function (song) {
            if (!song || !on || phase !== 'setup') return;
            clearInterval(timer);
            duel.song = song;
            duel.videoId = song.videoId;
            duel.title = song.title;
            duel.turn = 'a';
            lastPair = [duel.a.id, duel.b.id];
            stopSetupListener();
            phase = 'draw';
            buttons();
            phaseEndsAt = Date.now() + DRAW_SECONDS * 1000;
            TV().ref().child('duel').set({
                id: duel.id, phase: 'draw', a: duel.a, b: duel.b,
                song: { t: song.t || song.title, a: song.a || '', videoId: song.videoId }, turn: 'a'
            });
            showStage('draw');
            timer = setInterval(function () {
                var left = Math.ceil((phaseEndsAt - Date.now()) / 1000);
                $('duelCount').textContent = left > 0 ? 'Começa em ' + left + 's' : '';
                if (left <= 0) beginSinging();
            }, 250);
        };
        if (duel.song && duel.song.videoId) go(duel.song);
        else surpriseSong().then(go);
    }

    // Busca do karaokê na TV
    function bindSetupUi() {
        var form = $('duelSearchForm');
        if (!form || form.dataset.bound) return;
        form.dataset.bound = '1';
        form.addEventListener('submit', function (e) {
            e.preventDefault();
            var q = $('duelSearchInput').value.trim();
            if (q) searchSongs(q, $('duelResults'), function (song) { TV().ref().child('duel/song').set(song); });
        });
        $('duelSurpriseBtn').addEventListener('click', function () { surpriseSong(); });
    }

    function searchSongs(query, box, onPick) {
        var seq = ++searchSeq;
        box.replaceChildren(note('Buscando...'));
        var run = typeof window.__ytSearchStub === 'function'
            ? Promise.resolve(window.__ytSearchStub(query))
            : fetch('https://www.googleapis.com/youtube/v3/search?' + new URLSearchParams({
                part: 'snippet', maxResults: '4', q: query + ' karaoke', type: 'video',
                videoEmbeddable: 'true', regionCode: 'BR', key: CFG.youtubeApiKey
            }).toString()).then(function (r) { return r.ok ? r.json() : null; }).then(function (data) {
                return ((data && data.items) || []).filter(function (i) { return i.id && i.id.videoId; }).map(function (i) {
                    var th = i.snippet && i.snippet.thumbnails && (i.snippet.thumbnails.medium || i.snippet.thumbnails.default);
                    return { id: i.id.videoId, title: U.decodeHtml(i.snippet && i.snippet.title || 'Karaokê'), thumb: th && th.url };
                });
            });
        run.then(function (items) {
            if (seq !== searchSeq) return;
            box.replaceChildren();
            if (!items || !items.length) { box.appendChild(note('Nada encontrado. Tente outro nome.')); return; }
            items.slice(0, 4).forEach(function (it) {
                var b = document.createElement('button');
                b.type = 'button';
                b.className = 'duel-result-item';
                if (it.thumb) {
                    var img = document.createElement('img');
                    img.src = it.thumb;
                    img.alt = '';
                    b.appendChild(img);
                }
                var t = document.createElement('span');
                t.textContent = it.title;
                b.appendChild(t);
                b.addEventListener('click', function () {
                    onPick({ t: it.title, a: '', videoId: it.id, title: it.title });
                    box.replaceChildren();
                    $('duelSearchInput').value = '';
                });
                box.appendChild(b);
            });
        }).catch(function () {
            if (seq === searchSeq) box.replaceChildren(note('Sem conexão para buscar.'));
        });
    }

    function note(text) {
        var p = document.createElement('p');
        p.className = 'duel-note';
        p.textContent = text;
        return p;
    }

    function songLabel(song) {
        if (!song) return '';
        return song.a ? song.t + ' — ' + song.a : (song.title || song.t || '');
    }

    function renderSetup(message) {
        var st = $('duelStage');
        st.hidden = false;
        st.className = 'duel-stage setup';
        $('duelResult').hidden = true;
        $('duelVoteBar').hidden = true;
        $('duelSetup').hidden = false;
        st.querySelector('.duel-vs').hidden = false;
        $('duelTitle').textContent = message || 'Monte o duelo';
        ['a', 'b'].forEach(function (k) {
            var card = $('duelCard' + k.toUpperCase());
            var p = duel[k];
            TV().fillAvatar(card.querySelector('.d-av'), p ? p.photo : null);
            if (!p) card.querySelector('.d-av').textContent = '?';
            card.querySelector('.d-name').textContent = p ? p.name : 'Escolha';
            card.classList.toggle('empty', !p);
            card.classList.remove('win', 'lose');
            $('duelVotes' + k.toUpperCase()).textContent = '';
        });
        $('duelSong').textContent = duel.song ? '🎵 ' + songLabel(duel.song) : '🎵 Música: escolha abaixo ou toque em Música surpresa';
        var list = $('duelPeople');
        list.replaceChildren();
        var people = peopleNow();
        if (!people.length) list.appendChild(note('Ninguém conectado ainda. Entrem pelo QR.'));
        people.forEach(function (p) {
            var b = document.createElement('button');
            b.type = 'button';
            var side = duel.a && duel.a.id === p.id ? 'a' : (duel.b && duel.b.id === p.id ? 'b' : '');
            b.className = 'duel-chip' + (side ? ' on side-' + side : '');
            var av = document.createElement('span');
            av.className = 'chip-av';
            TV().fillAvatar(av, p.photo);
            var nm = document.createElement('span');
            nm.textContent = (side ? side.toUpperCase() + ' · ' : '') + p.name;
            b.append(av, nm);
            b.addEventListener('click', function () { pickPerson(p); });
            list.appendChild(b);
        });
        $('duelCount').textContent = 'Toque em duas pessoas, ou alguém desafia pelo celular. Sem escolha, a TV sorteia.';
    }

    function findKaraoke(song) {
        if (typeof window.__ytStub === 'function') return Promise.resolve(window.__ytStub(song));
        var params = new URLSearchParams({
            part: 'snippet', maxResults: '5', q: song.t + ' ' + song.a + ' karaoke',
            type: 'video', videoEmbeddable: 'true', regionCode: 'BR', key: CFG.youtubeApiKey
        });
        return fetch('https://www.googleapis.com/youtube/v3/search?' + params.toString())
            .then(function (res) { return res.ok ? res.json() : null; })
            .then(function (data) {
                var item = data && data.items && data.items.filter(function (i) { return i.id && i.id.videoId; })[0];
                return item ? { id: item.id.videoId, title: U.decodeHtml(item.snippet && item.snippet.title || song.t) } : null;
            })
            .catch(function () { return null; });
    }

    // ---------- Cantando ----------
    function beginSinging() {
        if (phase !== 'draw') return;
        clearInterval(timer);
        phase = 'singing';
        buttons();
        $('duelStage').hidden = true;
        duel.turn = 'a';
        turnStartedAt = Date.now();
        TV().ref().child('duel').update({ phase: 'singing', turn: 'a' });
        TV().playVideoId(duel.videoId);
        renderBanner();
        $('duelBanner').hidden = false;
        timer = setInterval(function () {
            var left = Math.max(0, TURN_SECONDS - (Date.now() - turnStartedAt) / 1000);
            $('duelTurnFill').style.width = (100 * left / TURN_SECONDS) + '%';
            if (left <= 0) swapTurn();
        }, 200);
    }

    function swapTurn() {
        if (phase !== 'singing') return;
        duel.turn = duel.turn === 'a' ? 'b' : 'a';
        turnStartedAt = Date.now();
        TV().ref().child('duel').update({ turn: duel.turn });
        renderBanner();
    }

    function renderBanner() {
        ['a', 'b'].forEach(function (k) {
            var side = $('duelSide' + k.toUpperCase());
            TV().fillAvatar(side.querySelector('.d-av'), duel[k].photo);
            side.querySelector('.d-name').textContent = duel[k].name;
            side.classList.toggle('turn', duel.turn === k);
        });
        $('duelTurnText').textContent = 'Vez de ' + duel[duel.turn].name;
    }

    // ---------- Votação ----------
    function beginVoting() {
        if (phase !== 'singing') return;
        clearInterval(timer);
        TV().pauseVideo();
        phase = 'voting';
        buttons();
        votes = {};
        $('duelBanner').hidden = true;
        phaseEndsAt = Date.now() + VOTE_SECONDS * 1000;
        TV().ref().child('duel').update({ phase: 'voting', votes: null, endsIn: VOTE_SECONDS });
        if (votesRef) votesRef.off('value', votesCb);
        votesRef = TV().ref().child('duel/votes');
        votesCb = votesRef.on('value', function (snap) {
            votes = snap.val() || {};
            delete votes[duel.a.id];
            delete votes[duel.b.id];
            renderVotes();
        });
        showStage('voting');
        timer = setInterval(function () {
            var left = Math.max(0, Math.ceil((phaseEndsAt - Date.now()) / 1000));
            $('duelCount').textContent = left + 's para votar';
            if (left <= 0) finishVoting();
        }, 250);
    }

    function tally() {
        var t = { a: 0, b: 0 };
        Object.keys(votes).forEach(function (k) { if (votes[k] === 'a' || votes[k] === 'b') t[votes[k]] += 1; });
        return t;
    }

    function renderVotes() {
        var t = tally();
        var total = t.a + t.b;
        $('duelVotesA').textContent = t.a + (t.a === 1 ? ' voto' : ' votos');
        $('duelVotesB').textContent = t.b + (t.b === 1 ? ' voto' : ' votos');
        $('duelBarA').style.width = (total ? 100 * t.a / total : 50) + '%';
    }

    function finishVoting() {
        if (phase !== 'voting') return;
        clearInterval(timer);
        if (votesRef) { votesRef.off('value', votesCb); votesRef = null; }
        var t = tally();
        var winner = t.a === t.b ? 'tie' : (t.a > t.b ? 'a' : 'b');
        if (winner === 'tie') {
            Modes().addPoints(duel.a.name, TIE_POINTS);
            Modes().addPoints(duel.b.name, TIE_POINTS);
        } else {
            var loser = winner === 'a' ? 'b' : 'a';
            Modes().addPoints(duel[winner].name, WIN_POINTS);
            Modes().addPoints(duel[loser].name, LOSE_POINTS);
        }
        phase = 'result';
        buttons();
        TV().ref().child('duel').update({ phase: 'result', winner: winner, votesA: t.a, votesB: t.b });
        showStage('result', { winner: winner, t: t });
        TV().confetti(4000);
        clearTimeout(timer);
        timer = setTimeout(function () {
            if (on && phase === 'result') {
                $('duelCount').textContent = 'Toque em Novo duelo para sortear outra dupla';
            }
        }, RESULT_SECONDS * 1000);
    }

    // ---------- Tela do duelo ----------
    function showStage(kind, data) {
        var st = $('duelStage');
        st.hidden = false;
        st.className = 'duel-stage ' + kind;
        $('duelCount').textContent = '';
        $('duelResult').hidden = true;
        $('duelVoteBar').hidden = true;
        $('duelVotesA').textContent = '';
        $('duelVotesB').textContent = '';
        $('duelSetup').hidden = true;
        $('duelCardA').classList.remove('empty');
        $('duelCardB').classList.remove('empty');
        if (kind === 'message' || kind === 'searching') {
            $('duelTitle').textContent = kind === 'searching' ? 'Sorteando a dupla e a música...' : data;
            $('duelSong').textContent = '';
            st.querySelector('.duel-vs').hidden = true;
            return;
        }
        st.querySelector('.duel-vs').hidden = false;
        ['a', 'b'].forEach(function (k) {
            var card = $('duelCard' + k.toUpperCase());
            TV().fillAvatar(card.querySelector('.d-av'), duel[k].photo);
            card.querySelector('.d-name').textContent = duel[k].name;
            card.classList.remove('win', 'lose');
        });
        $('duelSong').textContent = '🎵 ' + songLabel(duel.song);
        if (kind === 'draw') {
            $('duelTitle').textContent = 'Duelo sorteado!';
            return;
        }
        if (kind === 'voting') {
            $('duelTitle').textContent = 'Quem cantou melhor? Vote no celular!';
            $('duelVoteBar').hidden = false;
            renderVotes();
            return;
        }
        if (kind === 'result') {
            var w = data.winner;
            $('duelVoteBar').hidden = false;
            renderVotes();
            if (w === 'tie') {
                $('duelTitle').textContent = 'Empate! Os dois ganham ' + TIE_POINTS + ' pontos';
            } else {
                $('duelTitle').textContent = duel[w].name + ' venceu o duelo!';
                $('duelCard' + w.toUpperCase()).classList.add('win');
                $('duelCard' + (w === 'a' ? 'B' : 'A')).classList.add('lose');
            }
            $('duelResult').hidden = false;
            $('duelResult').textContent = w === 'tie'
                ? data.t.a + ' a ' + data.t.b
                : 'Vencedor +' + WIN_POINTS + ' pontos · quem perdeu leva +' + LOSE_POINTS + ' por topar o duelo';
        }
    }

    window.KaraokeModes.register({
        id: 'duel',
        name: 'Duelo',
        icon: '⚔️',
        start: start,
        stop: stop,
        next: next,
        reveal: reveal,
        videoEnded: videoEnded
    });
})();
