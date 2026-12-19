// Duelo na TV: sorteia duas pessoas (de qualquer canto da sala), sorteia a música,
// elas cantam revezando a vez e a plateia vota no celular em quem foi melhor.
(function () {
    'use strict';

    var U = window.KaraokeUtil;
    var CFG = window.KARAOKE;
    var SONGS = (window.KARAOKE_MUSICAS || []).slice();
    var DRAW_SECONDS = 12;
    var TURN_SECONDS = 20;
    var VOTE_SECONDS = 15;
    var RESULT_SECONDS = 8;
    var WIN_POINTS = 100;
    var LOSE_POINTS = 40;
    var TIE_POINTS = 70;

    var on = false;
    var phase = 'idle';      // idle | searching | draw | singing | voting | result
    var duel = null;         // { id, a, b, song, videoId, title, turn }
    var lastPair = [];
    var timer = null;
    var phaseEndsAt = 0;
    var turnStartedAt = 0;
    var votes = {};
    var votesRef = null;

    var $ = function (id) { return document.getElementById(id); };
    var TV = function () { return window.KaraokeTV; };
    var Modes = function () { return window.KaraokeModes; };

    function start() {
        on = true;
        lastPair = [];
        TV().ref().update({ mode: 'duel', duel: null });
        Modes().renderGameScores();
        draw();
    }

    function stop() {
        on = false;
        clearInterval(timer);
        if (votesRef) votesRef.off();
        TV().stopVideo();
        $('duelStage').hidden = true;
        $('duelBanner').hidden = true;
        phase = 'idle';
        duel = null;
    }

    function buttons() {
        var M = Modes();
        if (phase === 'draw') M.setButtons({ label: 'Começar agora', icon: '▶' }, { label: 'Sortear outra dupla', icon: '🎲' });
        else if (phase === 'singing') M.setButtons({ label: 'Trocar a vez', icon: '🔁' }, { label: 'Encerrar e votar', icon: '🗳' });
        else if (phase === 'voting') M.setButtons(null, { label: 'Fechar votação', icon: '✅' });
        else if (phase === 'searching') M.setButtons(null, null);
        else M.setButtons({ label: 'Novo duelo', icon: '⚔️' }, null);
    }

    function next() {
        if (!on) return;
        if (phase === 'draw') beginSinging();
        else if (phase === 'singing') swapTurn();
        else if (phase === 'result' || phase === 'idle') draw();
    }

    function reveal() {
        if (!on) return;
        if (phase === 'draw') draw();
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

    // ---------- Sorteio ----------
    function draw() {
        clearInterval(timer);
        TV().stopVideo();
        $('duelBanner').hidden = true;
        var people = TV().participants() || {};
        var ids = Object.keys(people);
        if (ids.length < 2) {
            phase = 'idle';
            buttons();
            Modes().setButtons({ label: 'Tentar de novo', icon: '⚔️' }, null);
            showStage('message', 'O Duelo precisa de pelo menos 2 celulares conectados. Peça para entrarem pelo QR.');
            return;
        }
        var pool = ids.length >= 4 ? ids.filter(function (id) { return lastPair.indexOf(id) === -1; }) : ids.slice();
        pool = shuffle(pool);
        var a = person(pool[0], people[pool[0]]);
        var b = person(pool[1], people[pool[1]]);
        lastPair = [a.id, b.id];
        var song = SONGS[Math.floor(Math.random() * SONGS.length)];
        phase = 'searching';
        buttons();
        showStage('searching');
        findKaraoke(song).then(function (video) {
            if (!on || phase !== 'searching') return;
            if (!video) {
                phase = 'idle';
                Modes().setButtons({ label: 'Sortear de novo', icon: '🎲' }, null);
                showStage('message', 'Não achei o karaokê de "' + song.t + '". Toque em Sortear de novo.');
                return;
            }
            duel = { id: 'd' + Date.now().toString(36), a: a, b: b, song: song, videoId: video.id, title: video.title, turn: 'a' };
            phase = 'draw';
            buttons();
            phaseEndsAt = Date.now() + DRAW_SECONDS * 1000;
            TV().ref().child('duel').set({
                id: duel.id, phase: 'draw', a: a, b: b,
                song: { t: song.t, a: song.a }, turn: 'a'
            });
            showStage('draw');
            timer = setInterval(function () {
                var left = Math.ceil((phaseEndsAt - Date.now()) / 1000);
                $('duelCount').textContent = left > 0 ? 'Começa em ' + left + 's' : '';
                if (left <= 0) beginSinging();
            }, 250);
        });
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
        if (votesRef) votesRef.off();
        votesRef = TV().ref().child('duel/votes');
        votesRef.on('value', function (snap) {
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
        if (votesRef) { votesRef.off(); votesRef = null; }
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
        $('duelSong').textContent = '🎵 ' + duel.song.t + ' — ' + duel.song.a;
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
