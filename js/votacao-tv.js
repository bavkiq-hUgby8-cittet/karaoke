// Hora de votar, na TV: abertura, toque sonoro, quem já votou e quantos faltam.
// Só mostra se a pessoa votou. A nota de cada um nunca aparece.
(function () {
    'use strict';

    var AWAY_MS = 10 * 60 * 1000;   // celular que saiu há menos de 10 min ainda aparece, apagado
    var SPLASH_MS = 2200;
    var MAX_CHIPS = 24;
    var $ = function (id) { return document.getElementById(id); };
    var seen = {};                  // id -> { name, photo, here, at }
    var chips = {};
    var splashTimer = null;
    var audio = null;

    // Guarda quem passou pela sala: o celular bloqueado some da lista do banco.
    function people(map) {
        var now = Date.now();
        Object.keys(map || {}).forEach(function (id) {
            var p = map[id] || {};
            seen[id] = { name: String(p.name || 'Alguém').slice(0, 20), photo: p.photo || null, here: true, at: now };
        });
        Object.keys(seen).forEach(function (id) {
            if (seen[id].here && !(map && map[id])) { seen[id].here = false; seen[id].at = now; }
        });
    }

    // Situação da votação. Quem canta fica de fora.
    function status(voting) {
        var votes = (voting && voting.votes) || {};
        var out = {};
        if (voting && voting.playerId) out[voting.playerId] = true;
        if (voting && voting.duel && voting.partnerId) out[voting.partnerId] = true;
        var hereNames = {};
        Object.keys(seen).forEach(function (id) { if (seen[id].here) hereNames[seen[id].name] = true; });
        var list = [];
        Object.keys(seen).forEach(function (id) {
            if (out[id]) return;
            var p = seen[id];
            var voted = votes[id] !== undefined && votes[id] !== null;
            var away = !p.here && !voted;
            // Saiu faz tempo, ou voltou com outro cadastro: não conta mais.
            if (away && (Date.now() - p.at > AWAY_MS || hereNames[p.name])) return;
            list.push({ id: id, name: p.name, photo: p.photo, voted: voted, away: away });
        });
        Object.keys(votes).forEach(function (id) {
            if (!out[id] && !seen[id]) list.push({ id: id, name: 'Alguém', photo: null, voted: true, away: false });
        });
        list.sort(function (a, b) { return a.name.localeCompare(b.name, 'pt-BR') || (a.id < b.id ? -1 : 1); });
        var count = function (f) { return list.filter(f).length; };
        return {
            list: list,
            voted: count(function (p) { return p.voted; }),
            missing: list.filter(function (p) { return !p.voted && !p.away; }),
            away: count(function (p) { return p.away; })
        };
    }

    function chip(p) {
        var el = document.createElement('div');
        var av = document.createElement('div');
        av.className = 'vp-av';
        if (window.KaraokeTV) window.KaraokeTV.fillAvatar(av, p.photo, '🙂');
        var name = document.createElement('div');
        name.className = 'vp-name';
        name.textContent = p.name;
        var mark = document.createElement('span');
        mark.className = 'vp-mark';
        el.append(av, name, mark);
        return el;
    }

    function render(voting) {
        var st = status(voting);
        $('statVotes').textContent = String(st.voted);
        $('statMissing').textContent = String(st.missing.length);
        var box = $('votingPeople');
        var shown = st.list;
        if (shown.length > MAX_CHIPS) {
            // Sala cheia: mostra primeiro quem falta votar.
            shown = shown.filter(function (p) { return !p.voted; }).concat(shown.filter(function (p) { return p.voted; })).slice(0, MAX_CHIPS);
        }
        box.classList.toggle('many', shown.length > 12);
        var keep = {};
        var nodes = shown.map(function (p) {
            var c = chips[p.id];
            if (!c || c.name !== p.name || c.photo !== p.photo) c = chips[p.id] = { el: chip(p), name: p.name, photo: p.photo };
            c.el.className = 'vp' + (p.voted ? ' voted' : p.away ? ' away' : ' missing');
            c.el.querySelector('.vp-mark').textContent = p.voted ? '✓' : p.away ? '💤' : '⏳';
            keep[p.id] = true;
            return c.el;
        });
        Object.keys(chips).forEach(function (id) { if (!keep[id]) delete chips[id]; });
        var same = nodes.length === box.children.length && nodes.every(function (n, i) { return box.children[i] === n; });
        if (!same) box.replaceChildren.apply(box, nodes);
        return st;
    }

    function alertText(st, left, duel) {
        if (st.voted && !st.missing.length && !st.away) return 'Todos votaram! 🎉';
        if (left <= 10 && st.missing.length === 1) return 'Só falta o voto de ' + st.missing[0].name + '!';
        if (left <= 10 && st.missing.length > 1) return 'Faltam ' + st.missing.length + ' votos! Olhe o celular';
        return duel ? 'Quem cantou melhor? Vote no celular!' : 'Hora de votar no celular!';
    }

    // Três notas curtas, feitas na hora. Sem som liberado, segue só a imagem.
    function chime() {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        try {
            audio = audio || new AC();
            if (audio.resume) audio.resume();
            [659.25, 830.61, 987.77, 1318.5].forEach(function (f, i) {
                var t = audio.currentTime + 0.05 + i * 0.16;
                var o = audio.createOscillator();
                var g = audio.createGain();
                o.type = 'triangle';
                o.frequency.value = f;
                g.gain.setValueAtTime(0.0001, t);
                g.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
                g.gain.exponentialRampToValueAtTime(0.0001, t + (i === 3 ? 0.9 : 0.3));
                o.connect(g);
                g.connect(audio.destination);
                o.start(t);
                o.stop(t + 1);
            });
        } catch (e) {}
    }

    function open(fresh) {
        clearTimeout(splashTimer);
        $('votingSplash').hidden = !fresh;
        if (!fresh) return;
        chime();
        splashTimer = setTimeout(function () { $('votingSplash').hidden = true; }, SPLASH_MS);
    }

    function close() {
        clearTimeout(splashTimer);
        $('votingSplash').hidden = true;
    }

    window.KaraokeVotacao = { people: people, status: status, render: render, alertText: alertText, open: open, close: close };
})();
