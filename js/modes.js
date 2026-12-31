// Menu de modos da TV: Karaokê, Duelo, Qual é a Música, Quem Canta Essa e Cantarola.
// Cada modo se registra aqui com start/stop/next/reveal e os nomes dos dois botões da barra.
(function () {
    'use strict';

    var modes = {};
    var order = [];
    var current = 'karaoke';
    var $ = function (id) { return document.getElementById(id); };

    function register(m) {
        modes[m.id] = m;
        order.push(m.id);
    }

    function busy() { return current !== 'karaoke'; }

    function TV() { return window.KaraokeTV; }

    function setButtons(next, reveal) {
        var n = $('btnQuizNext');
        var r = $('btnQuizReveal');
        if (next) { n.hidden = false; n.querySelector('.lbl').textContent = next.label; n.querySelector('.ic').textContent = next.icon || '⏭'; } else n.hidden = true;
        if (reveal) { r.hidden = false; r.querySelector('.lbl').textContent = reveal.label; r.querySelector('.ic').textContent = reveal.icon || '👀'; } else r.hidden = true;
    }

    function choose(id) {
        closeMenu();
        if (id === current) return;
        if (current !== 'karaoke' && modes[current]) modes[current].stop();
        current = id;
        var body = document.body;
        body.classList.toggle('alt-mode', id !== 'karaoke');
        order.concat(['karaoke']).forEach(function (k) { body.classList.toggle('mode-' + k, k === id); });
        var chip = $('modeChip');
        if (id === 'karaoke') {
            chip.hidden = true;
            $('scoreTitle').textContent = 'Placar';
            TV().ref().update({ mode: 'karaoke', quiz: null, duel: null });
            TV().renderScores();
            TV().resume();
        } else {
            chip.hidden = false;
            chip.textContent = modes[id].icon + ' ' + modes[id].name;
            $('scoreTitle').textContent = 'Placar dos jogos';
            TV().pauseVideo();
            modes[id].start();
        }
        TV().fitFrame();
    }

    function openMenu() {
        var menu = $('modeMenu');
        menu.querySelectorAll('[data-mode]').forEach(function (b) {
            b.classList.toggle('current', b.getAttribute('data-mode') === current);
        });
        menu.hidden = false;
        var first = menu.querySelector('[data-mode="' + current + '"]') || menu.querySelector('[data-mode]');
        if (first) first.focus();
    }

    function closeMenu() { $('modeMenu').hidden = true; }

    function next() { if (busy() && modes[current].next) modes[current].next(); }
    function reveal() { if (busy() && modes[current].reveal) modes[current].reveal(); }
    function videoEnded() { if (busy() && modes[current].videoEnded) modes[current].videoEnded(); }

    // Placar dos jogos (todos os modos menos o Karaokê somam aqui)
    var gameScores = null;
    var matchRows = null;      // placar da partida em andamento (Qual é a Música)
    function setMatchBoard(rows) {
        matchRows = rows;
        if (busy()) $('scoreTitle').textContent = rows ? 'Placar da partida' : 'Placar dos jogos';
        renderGameScores();
    }
    function renderGameScores() {
        if (!busy()) return;
        var U = window.KaraokeUtil;
        var list = $('scoreboard');
        var rows = matchRows ? matchRows.filter(function (r) { return r.points > 0; }) : U.scoreRows(gameScores);
        list.replaceChildren();
        if (!rows.length) {
            list.appendChild(TV().emptyState('🎮', 'Ninguém pontuou ainda'));
            return;
        }
        rows.slice(0, 10).forEach(function (row, i) {
            var item = document.createElement('div');
            item.className = 'score-item';
            var rank = document.createElement('div');
            rank.className = 'rank';
            rank.textContent = i < 3 ? ['🥇', '🥈', '🥉'][i] : String(i + 1);
            var name = document.createElement('div');
            name.className = 'name';
            name.textContent = row.name;
            var pts = document.createElement('div');
            pts.className = 'pts';
            pts.textContent = row.points + ' pts';
            item.append(rank, name, pts);
            list.appendChild(item);
        });
    }

    function addPoints(name, pts) {
        var U = window.KaraokeUtil;
        if (!name || !pts) return;
        TV().ref().child('quizScores/' + U.scoreKey(name)).transaction(function (cur) {
            var prev = typeof cur === 'number' ? cur : (cur && cur.points) || 0;
            return { name: name, points: prev + pts };
        });
    }

    document.addEventListener('DOMContentLoaded', function () {
        $('btnMode').addEventListener('click', openMenu);
        $('btnQuizNext').addEventListener('click', next);
        $('btnQuizReveal').addEventListener('click', reveal);
        $('modeMenuClose').addEventListener('click', closeMenu);
        $('modeMenu').addEventListener('click', function (e) {
            if (e.target === $('modeMenu')) closeMenu();
        });
        $('modeMenu').querySelectorAll('[data-mode]').forEach(function (b) {
            b.addEventListener('click', function () { choose(b.getAttribute('data-mode')); });
        });
        document.addEventListener('keydown', function (e) {
            if ($('modeMenu').hidden) return;
            if (e.key === 'Escape') { e.preventDefault(); closeMenu(); }
        });
        setTimeout(function () {
            var ref = TV() && TV().ref();
            if (!ref) return;
            ref.child('quizScores').on('value', function (snap) {
                gameScores = snap.val();
                renderGameScores();
            });
            // Se a TV recarregar no meio de um modo, volta ao Karaokê para todos.
            ref.child('mode').once('value', function (snap) {
                var v = snap.val();
                if (v && v !== 'karaoke') ref.update({ mode: 'karaoke', quiz: null, duel: null });
            });
        }, 0);
    });

    window.KaraokeModes = {
        register: register,
        busy: busy,
        current: function () { return current; },
        waiting: function () { return !!(busy() && modes[current].waiting && modes[current].waiting()); },
        choose: choose,
        openMenu: openMenu,
        next: next,
        reveal: reveal,
        videoEnded: videoEnded,
        setButtons: setButtons,
        addPoints: addPoints,
        renderGameScores: renderGameScores,
        setMatchBoard: setMatchBoard,
        resetGameScores: function () { TV().ref().child('quizScores').remove(); }
    };
})();
