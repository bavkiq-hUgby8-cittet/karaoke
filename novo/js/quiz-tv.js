// "Qual é a Música" na TV: toca um trecho instrumental, os celulares escolhem entre 4 opções.
// O áudio vem das prévias de 30 segundos do Deezer (versão instrumental ou karaokê quando existe).
(function () {
    'use strict';

    var U = window.KaraokeUtil;
    var TV = window.KaraokeTV;
    var SONGS = (window.KARAOKE_MUSICAS || []).slice();
    var ROUNDS = 10;
    var PLAY_SECONDS = 25;
    var REVEAL_SECONDS = 9;

    var on = false;
    var deck = [];
    var roundNo = 0;
    var round = null;          // { id, song, options, correct, startAt, preview, instrumental, cover }
    var phase = 'idle';        // idle | loading | playing | reveal | end
    var tickTimer = null;
    var phaseTimer = null;
    var answers = {};
    var answersRef = null;
    var quizScores = null;
    var audio = new Audio();
    audio.preload = 'auto';

    var $ = function (id) { return document.getElementById(id); };

    document.addEventListener('DOMContentLoaded', function () {
        if (!TV) return;
        $('btnMode').addEventListener('click', toggle);
        $('btnQuizNext').addEventListener('click', next);
        $('btnQuizReveal').addEventListener('click', reveal);
        setTimeout(function () {
            var ref = TV.ref();
            if (!ref) return;
            ref.child('quizScores').on('value', function (snap) {
                quizScores = snap.val();
                if (on) renderQuizScores();
            });
            // Se a TV recarregar no meio do jogo, volta ao Karaokê.
            ref.child('mode').once('value', function (snap) {
                if (snap.val() === 'quiz') ref.update({ mode: 'karaoke', quiz: null });
            });
        }, 0);
    });

    function active() { return on; }

    function toggle() {
        if (on) stop(); else start();
    }

    function start() {
        if (!SONGS.length) { TV.showToast('A lista de músicas está vazia', 'error'); return; }
        on = true;
        document.body.classList.add('quiz-mode');
        $('modeChip').hidden = false;
        $('btnMode').querySelector('.lbl').textContent = 'Voltar ao Karaokê';
        $('btnMode').querySelector('.ic').textContent = '🎤';
        $('quizStage').hidden = false;
        TV.pauseVideo();
        deck = shuffle(SONGS.slice());
        roundNo = 0;
        TV.ref().update({ mode: 'quiz', quizScores: null, quiz: null });
        renderQuizScores();
        TV.fitFrame();
        next();
    }

    function stop() {
        on = false;
        clearTimers();
        audio.pause();
        if (answersRef) answersRef.off();
        document.body.classList.remove('quiz-mode');
        $('modeChip').hidden = true;
        $('btnMode').querySelector('.lbl').textContent = 'Qual é a Música';
        $('btnMode').querySelector('.ic').textContent = '🎵';
        $('quizStage').hidden = true;
        phase = 'idle';
        TV.ref().update({ mode: 'karaoke', quiz: null });
        TV.renderScores();
        TV.resume();
        TV.fitFrame();
    }

    function clearTimers() {
        clearInterval(tickTimer);
        clearTimeout(phaseTimer);
    }

    function next() {
        if (!on || phase === 'loading') return;
        if (phase === 'end') {
            roundNo = 0;
            TV.ref().child('quizScores').remove();
        }
        clearTimers();
        audio.pause();
        if (roundNo >= ROUNDS) { finish(); return; }
        roundNo += 1;
        phase = 'loading';
        setStage('loading');
        loadRound(0);
    }

    function loadRound(tries) {
        var song = deck.shift();
        if (!song) { deck = shuffle(SONGS.slice()); song = deck.shift(); }
        findAudio(song).then(function (found) {
            if (!on) return;
            if (!found) {
                if (tries < 6) { loadRound(tries + 1); return; }
                phase = 'idle';
                roundNo -= 1;
                setStage('error');
                return;
            }
            startRound(song, found);
        });
    }

    function startRound(song, found) {
        var options = [song];
        var pool = shuffle(SONGS.filter(function (s) { return s !== song; }));
        while (options.length < 4 && pool.length) options.push(pool.shift());
        options = shuffle(options);
        round = {
            id: 'r' + Date.now().toString(36),
            song: song,
            options: options,
            correct: options.indexOf(song),
            startAt: 0,
            preview: found.preview,
            instrumental: found.instrumental,
            cover: found.cover
        };
        answers = {};
        audio.src = found.preview;
        audio.currentTime = 0;
        var started = audio.play();
        var go = function () {
            if (!on || !round) return;
            round.startAt = Date.now();
            phase = 'playing';
            setStage('playing');
            TV.ref().child('quiz').set({
                id: round.id,
                phase: 'playing',
                round: roundNo,
                total: ROUNDS,
                seconds: PLAY_SECONDS,
                options: options.map(function (o) { return o.t + ' — ' + o.a; }),
                startedAt: round.startAt
            });
            listenAnswers();
            tickTimer = setInterval(tick, 200);
            tick();
        };
        if (started && started.then) {
            started.then(go).catch(function () {
                TV.showToast('Toque em Próxima música para liberar o som', 'error');
                phase = 'idle';
                roundNo -= 1;
                setStage('blocked');
            });
        } else {
            go();
        }
    }

    function listenAnswers() {
        if (answersRef) answersRef.off();
        answersRef = TV.ref().child('quizAnswers/' + round.id);
        answersRef.on('value', function (snap) {
            answers = snap.val() || {};
            var n = Object.keys(answers).length;
            $('quizAnswered').textContent = n + (n === 1 ? ' resposta' : ' respostas');
        });
    }

    function tick() {
        if (phase !== 'playing') return;
        var elapsed = (Date.now() - round.startAt) / 1000;
        var left = Math.max(0, PLAY_SECONDS - elapsed);
        $('quizTimerFill').style.width = (100 * left / PLAY_SECONDS) + '%';
        $('quizTimerFill').classList.toggle('urgent', left <= 5);
        if (left <= 0) reveal();
    }

    function reveal() {
        if (phase !== 'playing' || !round) return;
        phase = 'reveal';
        clearTimers();
        var r = round;
        var winners = [];
        Object.keys(answers).forEach(function (pid) {
            var a = answers[pid] || {};
            if (Number(a.choice) !== r.correct) return;
            var secs = Math.max(0, Math.min(PLAY_SECONDS, (Number(a.ms) || PLAY_SECONDS * 1000) / 1000));
            var pts = Math.round(100 - 50 * (secs / PLAY_SECONDS));
            winners.push({ id: pid, name: U.cleanName(a.name || 'Jogador') || 'Jogador', pts: pts, secs: secs });
        });
        winners.sort(function (a, b) { return b.pts - a.pts; });
        winners.forEach(function (w) {
            TV.ref().child('quizScores/' + U.scoreKey(w.name)).transaction(function (cur) {
                var prev = typeof cur === 'number' ? cur : (cur && cur.points) || 0;
                return { name: w.name, points: prev + w.pts };
            });
        });
        TV.ref().child('quiz').update({
            phase: 'reveal',
            correct: r.correct,
            title: r.song.t,
            artist: r.song.a,
            cover: r.cover || null,
            winners: winners.slice(0, 20).map(function (w) { return { id: w.id, name: w.name, pts: w.pts }; })
        });
        setStage('reveal', winners);
        if (winners.length) TV.confetti(2500);
        phaseTimer = setTimeout(function () {
            if (on && phase === 'reveal') next();
        }, REVEAL_SECONDS * 1000);
    }

    function finish() {
        phase = 'end';
        audio.pause();
        var rows = U.scoreRows(quizScores);
        TV.ref().child('quiz').set({ phase: 'end', round: ROUNDS, total: ROUNDS, top: rows.slice(0, 3) });
        setStage('end', rows);
        if (rows.length) TV.confetti(4200);
    }

    // ---------- Tela ----------
    function setStage(kind, data) {
        var opts = $('quizOptions');
        var rev = $('quizReveal');
        var vinyl = $('quizVinyl');
        $('quizTag').hidden = true;
        $('quizCover').hidden = true;
        $('quizNote').hidden = false;
        $('quizEq').classList.remove('on');
        vinyl.classList.remove('spin');
        rev.hidden = true;
        opts.replaceChildren();
        $('quizRound').textContent = 'Rodada ' + Math.min(ROUNDS, Math.max(1, roundNo)) + ' de ' + ROUNDS;
        if (kind === 'loading') {
            $('quizQuestion').textContent = 'Escolhendo a música...';
            $('quizTimerFill').style.width = '100%';
            $('quizAnswered').textContent = '';
            return;
        }
        if (kind === 'error' || kind === 'blocked') {
            $('quizQuestion').textContent = kind === 'error'
                ? 'Não consegui tocar as músicas agora. Confira a internet e toque em Próxima música.'
                : 'Toque em Próxima música para liberar o som.';
            return;
        }
        if (kind === 'end') {
            $('quizRound').textContent = 'Fim de jogo';
            $('quizQuestion').textContent = 'Quem conhece mais música?';
            var rows = data || [];
            var medals = ['🥇', '🥈', '🥉'];
            rows.slice(0, 3).forEach(function (row, i) {
                var li = document.createElement('li');
                li.className = 'final';
                li.textContent = medals[i] + ' ' + row.name + ' · ' + row.points + ' pts';
                opts.appendChild(li);
            });
            if (!rows.length) {
                var li0 = document.createElement('li');
                li0.className = 'final';
                li0.textContent = 'Ninguém pontuou desta vez';
                opts.appendChild(li0);
            }
            $('quizAnswered').textContent = 'Próxima música começa outro jogo';
            return;
        }
        $('quizQuestion').textContent = kind === 'reveal' ? 'Era essa!' : 'Qual é a música?';
        if (!round.instrumental) {
            $('quizTag').hidden = false;
            $('quizTag').textContent = 'versão original';
        }
        round.options.forEach(function (o, i) {
            var li = document.createElement('li');
            li.className = 'opt opt-' + i;
            if (kind === 'reveal') li.classList.add(i === round.correct ? 'right' : 'wrong');
            var letter = document.createElement('b');
            letter.textContent = 'ABCD'[i];
            var txt = document.createElement('span');
            txt.textContent = o.t;
            var art = document.createElement('small');
            art.textContent = o.a;
            txt.appendChild(art);
            li.append(letter, txt);
            opts.appendChild(li);
        });
        if (kind === 'playing') {
            vinyl.classList.add('spin');
            $('quizEq').classList.add('on');
            return;
        }
        // revelação
        vinyl.classList.add('spin');
        if (round.cover) {
            $('quizCover').src = round.cover;
            $('quizCover').hidden = false;
            $('quizNote').hidden = true;
        }
        rev.hidden = false;
        $('quizAnswer').textContent = round.song.t;
        $('quizArtist').textContent = round.song.a;
        var winners = data || [];
        $('quizWinners').textContent = winners.length
            ? 'Acertaram: ' + winners.slice(0, 5).map(function (w) { return w.name + ' +' + w.pts; }).join(' · ') + (winners.length > 5 ? ' e mais ' + (winners.length - 5) : '')
            : 'Ninguém acertou essa!';
        $('quizTimerFill').style.width = '0%';
    }

    function renderQuizScores() {
        var list = $('scoreboard');
        var rows = U.scoreRows(quizScores);
        list.replaceChildren();
        if (!rows.length) {
            list.appendChild(TV.emptyState('🎵', 'Ninguém pontuou ainda'));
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

    // ---------- Deezer ----------
    function norm(s) {
        return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
    }

    function deezer(q) {
        if (typeof window.__deezerStub === 'function') return Promise.resolve(window.__deezerStub(q));
        return new Promise(function (resolve) {
            var cb = 'dz' + Date.now().toString(36) + Math.floor(Math.random() * 1e6);
            var tag = document.createElement('script');
            var timer = setTimeout(function () { done(null); }, 8000);
            function done(data) {
                clearTimeout(timer);
                try { delete window[cb]; } catch (e) { window[cb] = undefined; }
                tag.remove();
                resolve(data && data.data ? data.data : []);
            }
            window[cb] = done;
            tag.onerror = function () { done(null); };
            tag.src = 'https://api.deezer.com/search?q=' + encodeURIComponent(q) + '&limit=25&output=jsonp&callback=' + cb;
            document.head.appendChild(tag);
        });
    }

    var VERSION_RE = /karaok|instrumental|playback|backing track|minus one/i;
    var VOCAL_RE = /with (lead )?vocals?|com voz|vocal version|demo/i;

    function findAudio(song) {
        var title = norm(song.t);
        var artist = norm(song.a);
        var matches = function (t) { return t.preview && norm(t.title).indexOf(title) !== -1; };
        var original = Promise.all([
            deezer('artist:"' + song.a + '" track:"' + song.t + '"'),
            deezer(song.t + ' ' + song.a)
        ]).then(function (lists) {
            var all = lists[0].concat(lists[1]);
            return all.filter(function (t) {
                return matches(t) && t.artist && norm(t.artist.name).indexOf(artist.split(' ')[0]) !== -1 && !VERSION_RE.test(t.title);
            })[0] || all.filter(matches)[0] || null;
        });
        var instrumental = Promise.all([
            deezer(song.t + ' instrumental'),
            deezer(song.t + ' karaoke')
        ]).then(function (lists) {
            var all = lists[0].concat(lists[1]);
            var ok = all.filter(function (t) {
                var label = (t.title || '') + ' ' + (t.album && t.album.title || '') + ' ' + (t.artist && t.artist.name || '');
                return matches(t) && VERSION_RE.test(label) && !VOCAL_RE.test(label);
            });
            ok.sort(function (a, b) { return (/instrumental/i.test(b.title) ? 1 : 0) - (/instrumental/i.test(a.title) ? 1 : 0); });
            return ok[0] || null;
        });
        return Promise.all([original, instrumental]).then(function (res) {
            var orig = res[0];
            var inst = res[1];
            var pick = inst || orig;
            if (!pick) return null;
            var coverFrom = orig || inst;
            return {
                preview: pick.preview,
                instrumental: !!inst,
                cover: coverFrom && coverFrom.album ? (coverFrom.album.cover_xl || coverFrom.album.cover_big || coverFrom.album.cover_medium || null) : null
            };
        });
    }

    function shuffle(a) {
        for (var i = a.length - 1; i > 0; i--) {
            var j = Math.floor(Math.random() * (i + 1));
            var t = a[i]; a[i] = a[j]; a[j] = t;
        }
        return a;
    }

    window.KaraokeQuizTV = { active: active, toggle: toggle, next: next, reveal: reveal, _find: findAudio, _norm: norm };
})();
