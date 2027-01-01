// Jogos de adivinhar na TV: "Qual é a Música", "Quem Canta Essa" e "Cantarola".
// Os dois primeiros tocam a prévia de 30 segundos do Deezer (instrumental ou karaokê quando existe).
// No Cantarola não toca nada: o celular de uma pessoa mostra a música em segredo e ela cantarola.
(function () {
    'use strict';

    var U = window.KaraokeUtil;
    var SONGS = (window.KARAOKE_MUSICAS || []).filter(function (x) { return (x.i || x.o) && !x.d; });   // d = só da demonstração
    var DEMO = (window.KARAOKE_MUSICAS || []).filter(function (x) { return (x.i || x.o) && x.d; });
    var DEMO_SECONDS = 14;
    var DEMO_NAMES = ['Lia', 'Bento', 'Tio Zeca', 'Aurora', 'Dudu', 'Clarice', 'Nico', 'Teresa'];
    var demoOn = false;
    var demoToken = 0;
    var demoDeck = [];
    var demoTimers = [];
    var BG_POOL = 120;         // "Só música": umas 1h sem repetir; depois volta às que já ficaram de fora da partida
    var BG_VOLUME = 0.7;
    var BG_SILENCE = 'data:audio/wav;base64,UklGRiwAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQgAAACAgICAgICAgA==';
    var bgOn = false;
    var bgToken = 0;
    var bgDeck = [];
    var bgLast = [];
    var bgTimer = null;
    var ROUNDS = 10;
    var ROUND_CHOICES = [10, 15, 20];
    var rounds = ROUNDS;       // escolhido na tela de entrada do Qual é a Música
    var match = null;          // a partida: pontos, acertos e músicas de cada pessoa (só na memória da TV)
    var photos = {};           // foto de quem entrou, guardada na TV: não some se o celular desconectar
    var partyTimer = null;
    var partyOn = false;
    var played = {};           // músicas que já tocaram nesta sala: não voltam até alguém tocar em Repetir músicas
    var REVEAL_SECONDS = 9;
    var LOBBY_MAX = 12;
    var BOARD_MAX = 18;
    var POP_GAP = 360;         // espaço entre dois avisos de "já respondeu"

    var VARIANTS = {
        quiz: { id: 'quiz', name: 'Qual é a Música', icon: '🎵', audio: true, lobby: true, board: true, seconds: 25, question: 'Qual é a música?' },
        artist: { id: 'artist', name: 'Quem Canta Essa', icon: '🎙️', audio: true, seconds: 25, question: 'Quem canta essa?' },
        hum: { id: 'hum', name: 'Cantarola', icon: '🎶', audio: false, seconds: 40, question: 'Que música é essa?' }
    };

    var V = null;              // variante ativa
    var deck = [];
    var roundNo = 0;
    var round = null;
    var phase = 'idle';        // idle | lobby | loading | playing | reveal | end | empty
    var tickTimer = null;
    var phaseTimer = null;
    var answers = {};
    var answersRef = null;
    var arrivedAt = {};        // quando cada resposta chegou na TV, em ms desde o começo da música
    var relogio = null;        // hora comum da sala (js/relogio.js)
    var GRACE = 1200;          // espera depois do fim do tempo: quem tocou a tempo com internet lenta ainda entra
    var popSeen = {};          // quem já teve o aviso nesta rodada
    var popQueue = [];
    var popTimer = null;
    var hummerOrder = [];
    var lobbyRef = null;
    var lobbyCb = null;
    var lobbyAt = 0;
    var lobbyReady = null;     // chega quando a sala contou quais músicas já tocaram
    var audio = new Audio();
    window.__quizAudio = audio;
    audio.preload = 'auto';

    var $ = function (id) { return document.getElementById(id); };
    var TV = function () { return window.KaraokeTV; };
    var Modes = function () { return window.KaraokeModes; };

    function start(variantId) {
        V = VARIANTS[variantId];
        if (!SONGS.length) { TV().showToast('A lista de músicas está vazia', 'error'); return; }
        $('quizStage').hidden = false;
        deck = shuffle(SONGS.slice());
        roundNo = 0;
        phase = 'idle';
        hummerOrder = [];
        match = null;
        photos = {};
        rounds = savedRounds();
        TV().ref().update({ mode: V.id, quiz: null });
        if (!relogio) relogio = window.KaraokeRelogio.criar(TV().ref().child('relogio').push(), firebase.database.ServerValue.TIMESTAMP, TV().serverOffset);
        relogio.medir(5);
        Modes().renderGameScores();
        var variant = V;
        // A sala lembra as músicas que já tocaram para não repetir. A TV guarda uma cópia,
        // que vale se a internet falhar ou se o Reset apagar a sala.
        played = localPlayed();
        var ready = new Promise(function (resolve) {
            var guard = setTimeout(resolve, 3000);
            var done = function () { clearTimeout(guard); resolve(); };
            TV().ref().child('played').once('value').then(function (snap) {
                var saved = snap.val() || {};
                Object.keys(played).forEach(function (k) {
                    if (!saved[k]) { saved[k] = played[k]; TV().ref().child('played/' + k).set(played[k]); }
                });
                played = saved;
                saveLocal();
                done();
            }).catch(done);
        });
        if (V.lobby) {
            lobbyReady = ready;
            openLobby();
            ready.then(renderLeft);
            return;
        }
        ready.then(function () { if (V === variant && phase === 'idle') { deck = freshDeck(); next(); } });
    }

    // ---------- Tela de entrada: QR Code parado até alguém tocar em Iniciar ----------
    function openLobby() {
        phase = 'lobby';
        roundNo = 0;
        lobbyAt = Date.now();
        pickRounds(rounds);
        buttons();
        $('quizLobbyQr').src = $('qrBig').src;
        $('quizLobbyTitle').textContent = V.icon + ' ' + V.name;
        $('quizStage').classList.add('lobby');
        $('quizLobby').hidden = false;
        lobbyRef = TV().ref().child('participants');
        lobbyCb = lobbyRef.on('value', function (snap) { renderLobby(snap.val() || {}); });
        $('quizStart').focus();
    }

    function closeLobby() {
        stopDemo();
        stopBg();
        if (lobbyRef) { lobbyRef.off('value', lobbyCb); lobbyRef = null; }
        $('quizLobby').hidden = true;
        $('quizStage').classList.remove('lobby');
    }

    function savedRounds() {
        var n = 0;
        try { n = Number(localStorage.getItem(U.storageKey('rounds'))); } catch (e) {}
        return ROUND_CHOICES.indexOf(n) !== -1 ? n : ROUNDS;
    }

    function pickRounds(n) {
        rounds = n;
        try { localStorage.setItem(U.storageKey('rounds'), String(n)); } catch (e) {}
        document.querySelectorAll('#quizRounds [data-rounds]').forEach(function (b) {
            var on = Number(b.getAttribute('data-rounds')) === n;
            b.classList.toggle('on', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        renderLeft();
    }

    // Guarda a foto de quem está na sala. Vale até o fim da partida, mesmo que o celular durma.
    function keepPhotos(people) {
        Object.keys(people || {}).forEach(function (id) {
            var src = U.safeDataImage(people[id] && people[id].photo);
            if (src) photos[id] = src;
        });
    }

    function renderLobby(people) {
        keepPhotos(people);
        var ids = Object.keys(people).sort(function (a, b) {
            return (Number(people[a] && people[a].timestamp) || 0) - (Number(people[b] && people[b].timestamp) || 0);
        });
        var n = ids.length;
        $('quizLobbyCount').textContent = !n ? 'Ninguém entrou ainda' : (n === 1 ? '1 pessoa já entrou' : n + ' pessoas já entraram');
        var list = $('quizLobbyPeople');
        list.replaceChildren();
        // Quem entrou por último aparece primeiro.
        ids.reverse().slice(0, LOBBY_MAX).forEach(function (id) {
            var p = people[id] || {};
            var chip = document.createElement('span');
            chip.className = 'duel-chip';
            var av = document.createElement('span');
            av.className = 'chip-av';
            TV().fillAvatar(av, p.photo);
            var nm = document.createElement('span');
            nm.textContent = U.cleanName(p.name || 'Alguém') || 'Alguém';
            chip.append(av, nm);
            list.appendChild(chip);
        });
        if (n > LOBBY_MAX) {
            var more = document.createElement('span');
            more.className = 'lobby-more';
            more.textContent = 'e mais ' + (n - LOBBY_MAX);
            list.appendChild(more);
        }
    }

    function beginGame() {
        // Um toque duplo no menu não pode começar a partida sem querer.
        if (phase !== 'lobby' || Date.now() - lobbyAt < 700) return;
        hideTitle();
        var variant = V;
        closeLobby();
        phase = 'loading';
        match = { rounds: rounds, players: {}, songs: [] };
        buttons();
        setStage('loading');
        lobbyReady.then(function () {
            if (V !== variant || phase !== 'loading') return;
            // Nunca promete mais rodadas do que músicas que ainda não tocaram.
            match.rounds = Math.max(1, Math.min(rounds, songsLeft().length || rounds));
            Modes().setMatchBoard([]);
            phase = 'idle';
            deck = freshDeck();
            next();
        });
    }

    function songKey(song) {
        return (song.t + '~' + song.a).replace(/[.#$[\]\/]/g, '').slice(0, 140);
    }

    function localPlayed() {
        try { return JSON.parse(localStorage.getItem(U.storageKey('played'))) || {}; } catch (e) { return {}; }
    }

    function saveLocal() {
        try { localStorage.setItem(U.storageKey('played'), JSON.stringify(played)); } catch (e) {}
    }

    function wasPlayed(song) { return !!played[songKey(song)]; }

    function songsLeft() { return SONGS.filter(function (s) { return !wasPlayed(s); }); }

    // n = música incluída depois. No Cantarola as mais conhecidas vêm antes, porque alguém precisa saber a melodia.
    function freshDeck() {
        var left = shuffle(songsLeft());
        if (!V || V.id !== 'hum') return left;
        return left.filter(function (s) { return !s.n; }).concat(left.filter(function (s) { return s.n; }));
    }

    function markPlayed(song) {
        var key = songKey(song);
        played[key] = Date.now();
        saveLocal();
        TV().ref().child('played/' + key).set(played[key]);
    }

    function renderLeft() {
        if (phase !== 'lobby') return;
        var n = songsLeft().length;
        $('quizLobbyLeft').textContent = !n ? 'Todas as músicas já tocaram.'
            : n < rounds ? 'Só dá para ' + n + (n === 1 ? ' rodada' : ' rodadas') + ' sem repetir música.'
            : n + ' músicas ainda não tocaram.';
    }

    // Acabaram as músicas novas: a TV avisa e para. Só repete se alguém mandar.
    function runOut() {
        phase = 'empty';
        TV().ref().child('quiz').remove();
        roundNo = Math.max(0, roundNo - 1);
        buttons();
        setStage('message', 'Todas as ' + SONGS.length + ' músicas já tocaram! Para não repetir, o jogo parou aqui.');
    }

    function repeatSongs() {
        played = {};
        saveLocal();
        TV().ref().child('played').remove();
        deck = freshDeck();
        phase = 'idle';
        next();
    }

    function stop() {
        clearTimers();
        audio.pause();
        closeLobby();
        if (answersRef) answersRef.off();
        clearPops();
        stopParty();
        Modes().setMatchBoard(null);
        $('quizStage').classList.remove('ranking', 'party');
        $('quizStage').hidden = true;
        phase = 'idle';
        V = null;
    }

    function clearTimers() {
        clearInterval(tickTimer);
        clearTimeout(phaseTimer);
    }

    function buttons() {
        if (phase === 'lobby') Modes().setButtons({ label: 'Iniciar', icon: '▶' }, !DEMO.length ? null
            : demoOn ? { label: 'Parar demonstração', icon: '⏹' } : { label: 'Demonstração', icon: '📺' });
        else if (phase === 'playing') Modes().setButtons({ label: 'Pular música', icon: '⏭' }, { label: 'Revelar', icon: '👀' });
        else if (phase === 'end') Modes().setButtons({ label: 'Jogar de novo', icon: '🔁' }, null);
        else if (phase === 'empty') Modes().setButtons({ label: 'Ver placar', icon: '🏆' }, { label: 'Repetir músicas', icon: '🔁' });
        else Modes().setButtons({ label: 'Próxima música', icon: '⏭' }, null);
    }

    function next() {
        if (!V || phase === 'loading') return;
        if (phase === 'lobby') { beginGame(); return; }
        if (phase === 'empty') { clearTimers(); finish(); return; }
        if (phase === 'end') {
            stopParty();
            roundNo = 0;
            if (V.lobby) {
                // Jogar de novo volta à entrada: dá para mudar as rodadas e entrar mais gente.
                clearTimers();
                audio.pause();
                $('quizStage').classList.remove('party');
                TV().ref().child('quiz').remove();
                Modes().setMatchBoard(null);
                openLobby();
                renderLeft();
                return;
            }
        }
        clearTimers();
        audio.pause();
        if (roundNo >= totalRounds()) { finish(); return; }
        roundNo += 1;
        phase = 'loading';
        buttons();
        setStage('loading');
        if (V.audio) loadRound(0); else startHum();
    }

    function totalRounds() { return V && V.board && match ? match.rounds : ROUNDS; }

    function pickSong() {
        while (deck.length && wasPlayed(deck[0])) deck.shift();
        return deck.shift() || null;
    }

    function loadRound(tries) {
        var song = pickSong();
        var variant = V;
        if (!song) { runOut(); return; }
        audioById(song).then(function (found) {
            if (V !== variant) return;
            if (!found) {
                if (tries < 6) { loadRound(tries + 1); return; }
                failRound('Não consegui tocar as músicas agora. Confira a internet e toque em Próxima música.');
                return;
            }
            startRound(song, found, null, tries);
        });
    }

    function failRound(text) {
        phase = 'idle';
        roundNo = Math.max(0, roundNo - 1);
        buttons();
        setStage('message', text);
    }

    // Cantarola: escolhe quem cantarola, em rodízio entre quem está com o celular aberto.
    function startHum() {
        var people = TV().participants() || {};
        var ids = Object.keys(people);
        if (ids.length < 2) {
            failRound('O Cantarola precisa de pelo menos 2 celulares conectados. Peça para entrarem pelo QR.');
            return;
        }
        hummerOrder = hummerOrder.filter(function (id) { return ids.indexOf(id) !== -1; });
        if (!hummerOrder.length) hummerOrder = shuffle(ids.slice());
        var song = pickSong();
        if (!song) { runOut(); return; }
        var hid = hummerOrder.shift();
        var p = people[hid] || {};
        startRound(song, null, { id: hid, name: U.cleanName(p.name || 'Alguém') || 'Alguém', photo: U.safeDataImage(p.photo) || null });
    }

    function buildOptions(song) {
        if (V.id === 'artist') {
            var artists = [song.a];
            shuffle(SONGS.map(function (s) { return s.a; })).forEach(function (a) {
                if (artists.length < 4 && artists.indexOf(a) === -1) artists.push(a);
            });
            artists = shuffle(artists);
            return { items: artists.map(function (a) { return { t: a, a: '' }; }), correct: artists.indexOf(song.a) };
        }
        var opts = [song];
        // As erradas saem primeiro das que ainda não tocaram: assim ninguém elimina opção de memória.
        var others = shuffle(SONGS.filter(function (s) { return s !== song && norm(s.t) !== norm(song.t); }));
        others.filter(function (s) { return !wasPlayed(s); }).concat(others.filter(wasPlayed)).forEach(function (s) {
            if (opts.length < 4 && opts.every(function (o) { return norm(o.t) !== norm(s.t); })) opts.push(s);
        });
        opts = shuffle(opts);
        return { items: opts, correct: opts.indexOf(song) };
    }

    function startRound(song, found, hummer, tries) {
        var built = buildOptions(song);
        round = {
            id: 'r' + Date.now().toString(36),
            song: song,
            options: built.items,
            correct: built.correct,
            startAt: 0,
            instrumental: found ? found.instrumental : true,
            cover: found ? found.cover : null,
            hummer: hummer
        };
        answers = {};
        arrivedAt = {};
        clearPops();
        var go = function () {
            if (!V || !round) return;
            round.startAt = Date.now();
            round.t0 = Math.round(relogio.agora());
            markPlayed(song);   // só conta como tocada quando o som começou
            phase = 'playing';
            buttons();
            setStage('playing');
            var data = {
                id: round.id,
                variant: V.id,
                phase: 'playing',
                round: roundNo,
                total: totalRounds(),
                seconds: V.seconds,
                question: questionText(),
                options: round.options.map(function (o) { return o.a ? o.t + ' — ' + o.a : o.t; }),
                startedAt: round.startAt,
                t0: round.t0      // começo da música pela hora comum: todos os celulares contam daqui
            };
            if (V.board) {
                keepPhotos(TV().participants());
                match.songs.push(song);
                data.board = publicBoard();
            }
            if (hummer) {
                data.hummerId = hummer.id;
                data.hummerName = hummer.name;
                data.secret = { t: song.t, a: song.a };
            }
            TV().ref().child('quiz').set(data);
            listenAnswers();
            tickTimer = setInterval(tick, 200);
            tick();
        };
        if (!V.audio) { go(); return; }
        audio.src = found.preview;
        try { audio.currentTime = 0; } catch (e) {}
        // Trecho que não abre: tenta a outra gravação da mesma música e, se não der, vai para outra música.
        var mine = round;
        var attempt = function () {
            var over = false;
            var slow = setTimeout(function () { broke({ name: 'Timeout' }); }, 10000);
            var broke = function (err) {
                if (over) return;
                over = true;
                clearTimeout(slow);
                if (!V || round !== mine || phase !== 'loading') return;
                if (err && err.name === 'NotAllowedError') { failRound('Toque em Próxima música para liberar o som.'); return; }
                if (found.other) {
                    audio.src = found.other;
                    found.other = null;
                    mine.instrumental = found.otherInstrumental;
                    attempt();
                    return;
                }
                if ((tries || 0) < 6) { loadRound((tries || 0) + 1); return; }
                failRound('Não consegui tocar as músicas agora. Confira a internet e toque em Próxima música.');
            };
            var fine = function () {
                if (over) return;
                over = true;
                clearTimeout(slow);
                if (round === mine && phase === 'loading') go();
            };
            var started = audio.play();
            if (started && started.then) started.then(fine, broke);
            else fine();
        };
        attempt();
    }

    function questionText() {
        if (V.id === 'hum' && round.hummer) return 'Que música ' + round.hummer.name + ' está cantarolando?';
        return V.question;
    }

    function listenAnswers() {
        if (answersRef) answersRef.off();
        answersRef = TV().ref().child('quizAnswers/' + round.id);
        answersRef.on('value', function (snap) {
            answers = snap.val() || {};
            if (round && round.hummer) delete answers[round.hummer.id];
            Object.keys(answers).forEach(function (pid) { if (!(pid in arrivedAt)) arrivedAt[pid] = Date.now() - round.startAt; });
            var n = Object.keys(answers).length;
            $('quizAnswered').textContent = n + (n === 1 ? ' resposta' : ' respostas');
            announceAnswers();
        });
    }

    // ---------- "Ramon já respondeu!": sobe na TV na hora do toque, sem dizer se acertou ----------
    function announceAnswers() {
        if (!V || !V.board || phase !== 'playing') return;
        Object.keys(answers).filter(function (pid) { return !popSeen[pid]; }).sort(function (a, b) {
            return answerMs(a) - answerMs(b);
        }).forEach(function (pid) {
            popSeen[pid] = true;
            popQueue.push(pid);
        });
        // Quem tocou antes passa na frente, mesmo que a resposta tenha chegado depois.
        popQueue.sort(function (a, b) { return answerMs(a) - answerMs(b); });
        if (!popTimer) nextPop();
    }

    function nextPop() {
        popTimer = null;
        if (phase !== 'playing' || !popQueue.length) return;
        showPop(popQueue.shift());
        // Muita gente junto: um atrás do outro, mais depressa se a rodada estiver acabando.
        var left = V.seconds * 1000 - (Date.now() - round.startAt) - 1000;
        var gap = Math.max(120, Math.min(POP_GAP, left / (popQueue.length + 1)));
        popTimer = setTimeout(nextPop, gap);
    }

    function showPop(pid) {
        var a = answers[pid] || {};
        var p = (TV().participants() || {})[pid] || {};
        var pop = document.createElement('div');
        pop.className = 'quiz-pop';
        var av = document.createElement('span');
        av.className = 'pop-av';
        var nm = document.createElement('b');
        nm.textContent = U.cleanName(a.name || p.name) || 'Alguém';
        personAvatar(av, pid, nm.textContent);
        var tx = document.createElement('span');
        tx.textContent = 'já respondeu!';
        pop.append(av, nm, tx);
        $('quizPops').appendChild(pop);
        setTimeout(function () { pop.remove(); }, 4000);
    }

    function clearPops() {
        clearTimeout(popTimer);
        popTimer = null;
        popQueue = [];
        popSeen = {};
        $('quizPops').replaceChildren();
    }

    // Tempo do toque, em ms desde que a música começou, na mesma hora para todos.
    // Ninguém pode ter tocado depois de a resposta chegar ao servidor: esse é o limite.
    // Celular com a página antiga aberta conta do jeito errado: para ele vale a chegada na TV.
    function answerMs(pid) {
        var a = answers[pid];
        if (!a) return Infinity;
        var came = isFinite(arrivedAt[pid]) ? arrivedAt[pid] : Infinity;
        if (!a.real) return Math.max(1, came);
        var ms = Number(a.ms);
        var limit = Number(a.at) > 0 ? Number(a.at) - round.t0 : came;
        return Math.max(1, Math.min(ms > 0 ? ms : Infinity, Math.max(1, limit)));
    }

    function tick() {
        if (phase !== 'playing') return;
        var elapsed = (Date.now() - round.startAt) / 1000;
        var left = Math.max(0, V.seconds - elapsed);
        $('quizTimerFill').style.width = (100 * left / V.seconds) + '%';
        $('quizTimerFill').classList.toggle('urgent', left <= 5);
        if (elapsed * 1000 >= V.seconds * 1000 + GRACE) reveal();
    }

    function reveal() {
        if (!V) return;
        if (phase === 'lobby') { toggleDemo(); return; }
        if (phase === 'empty') { repeatSongs(); return; }
        if (phase !== 'playing' || !round) { next(); return; }
        phase = 'reveal';
        relogio.medir(2);
        clearTimers();
        var r = round;
        var winners = [];
        var times = {};
        clearPops();
        Object.keys(answers).forEach(function (pid) {
            if (r.hummer && pid === r.hummer.id) return;
            var a = answers[pid] || {};
            if (Number(a.choice) !== r.correct) return;
            var secs = Math.max(0, Math.min(V.seconds, answerMs(pid) / 1000));
            var pts = Math.round(100 - 50 * (secs / V.seconds));
            winners.push({ id: pid, name: U.cleanName(a.name || 'Jogador') || 'Jogador', pts: pts });
            times[pid] = answerMs(pid);
        });
        winners.sort(function (a, b) { return b.pts - a.pts || (times[a.id] === times[b.id] ? 0 : times[a.id] - times[b.id]); });
        winners.forEach(function (w) { Modes().addPoints(w.name, w.pts); });
        if (V.board) scoreMatch(winners, times);
        var hummerPts = 0;
        if (r.hummer) {
            hummerPts = Math.min(100, winners.length * 30);
            if (hummerPts) Modes().addPoints(r.hummer.name, hummerPts);
        }
        TV().ref().child('quiz').update({
            phase: 'reveal',
            correct: r.correct,
            title: r.song.t,
            artist: r.song.a,
            cover: r.cover || null,
            hummerPts: hummerPts,
            winners: winners.slice(0, 60),
            board: V.board ? publicBoard() : null
        });
        buttons();
        setStage('reveal', { winners: winners, times: times, hummerPts: hummerPts });
        if (winners.length) TV().confetti(2500);
        phaseTimer = setTimeout(function () {
            if (V && phase === 'reveal') next();
        }, REVEAL_SECONDS * 1000);
    }

    function finish() {
        phase = 'end';
        audio.pause();
        var variant = V;
        buttons();
        if (V.board) { endMatch(); return; }
        TV().ref().child('quizScores').once('value', function (snap) {
            if (V !== variant) return;
            var rows = U.scoreRows(snap.val());
            TV().ref().child('quiz').set({ variant: variant.id, phase: 'end', round: ROUNDS, total: ROUNDS, top: rows.slice(0, 3) });
            setStage('end', rows);
            if (rows.length) TV().confetti(4200);
        });
    }

    // ---------- Tela ----------
    function setStage(kind, data) {
        var opts = $('quizOptions');
        var rev = $('quizReveal');
        var vinyl = $('quizVinyl');
        var note = $('quizNote');
        $('quizTag').hidden = true;
        $('quizCover').hidden = true;
        note.hidden = false;
        note.replaceChildren();
        note.textContent = V && V.id === 'hum' ? '🎶' : '♪';
        $('quizLabel').classList.remove('hummer');
        $('quizEq').classList.remove('on');
        vinyl.classList.remove('spin');
        rev.hidden = true;
        $('quizStage').classList.remove('ranking', 'party');
        opts.replaceChildren();
        var prefix = V ? V.icon + ' ' + V.name + ' · ' : '';
        $('quizRound').textContent = prefix + 'Rodada ' + Math.min(totalRounds(), Math.max(1, roundNo)) + ' de ' + totalRounds();
        if (kind === 'loading') {
            $('quizQuestion').textContent = V && V.id === 'hum' ? 'Escolhendo quem cantarola...' : 'Escolhendo a música...';
            $('quizTimerFill').style.width = '100%';
            $('quizAnswered').textContent = '';
            return;
        }
        if (kind === 'message') {
            $('quizQuestion').textContent = data;
            $('quizAnswered').textContent = '';
            return;
        }
        if (kind === 'end') {
            $('quizRound').textContent = prefix + 'Fim de jogo';
            $('quizQuestion').textContent = 'Placar dos jogos';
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
            $('quizAnswered').textContent = 'Jogar de novo começa outra partida';
            return;
        }
        $('quizQuestion').textContent = kind === 'reveal' ? 'Era essa!' : questionText();
        if (V.audio && !round.instrumental) {
            $('quizTag').hidden = false;
            $('quizTag').textContent = 'versão original';
        }
        if (round.hummer) {
            TV().fillAvatar(note, round.hummer.photo, '🎶');
            $('quizLabel').classList.add('hummer');
        }
        round.options.forEach(function (o, i) {
            var li = document.createElement('li');
            li.className = 'opt opt-' + i;
            if (kind === 'reveal') li.classList.add(i === round.correct ? 'right' : 'wrong');
            var letter = document.createElement('b');
            letter.textContent = 'ABCD'[i];
            var txt = document.createElement('span');
            txt.textContent = o.t;
            if (o.a) {
                var art = document.createElement('small');
                art.textContent = o.a;
                txt.appendChild(art);
            }
            li.append(letter, txt);
            opts.appendChild(li);
        });
        if (kind === 'playing') {
            if (V.audio) {
                vinyl.classList.add('spin');
                $('quizEq').classList.add('on');
            }
            return;
        }
        // revelação
        if (V.audio) vinyl.classList.add('spin');
        if (round.cover) {
            $('quizCover').src = round.cover;
            $('quizCover').hidden = false;
            note.hidden = true;
        }
        rev.hidden = false;
        $('quizAnswer').textContent = round.song.t;
        $('quizArtist').textContent = round.song.a;
        var winners = (data && data.winners) || [];
        var line = winners.length
            ? 'Acertaram: ' + winners.slice(0, 5).map(function (w) { return w.name + ' +' + w.pts; }).join(' · ') + (winners.length > 5 ? ' e mais ' + (winners.length - 5) : '')
            : 'Ninguém acertou essa!';
        if (round.hummer && data && data.hummerPts) line += '  ·  ' + round.hummer.name + ' +' + data.hummerPts + ' por cantarolar';
        $('quizWinners').textContent = line;
        $('quizTimerFill').style.width = '0%';
        if (V.board) renderBoard(winners, (data && data.times) || {});
    }

    // Placar da rodada: quem acertou, do mais rápido ao mais lento, ocupando a tela toda.
    function renderBoard(winners, times) {
        $('quizStage').classList.add('ranking');
        var cover = $('boardCover');
        cover.hidden = !round.cover;
        if (round.cover) cover.src = round.cover;
        var letter = $('boardLetter');
        letter.className = 'board-letter opt-' + round.correct;
        letter.firstElementChild.textContent = 'ABCD'[round.correct];
        $('boardSong').textContent = round.song.t;
        $('boardArtist').textContent = round.song.a;
        var n = winners.length;
        $('boardTitle').textContent = !n ? '' : (n === 1 ? 'Só uma pessoa acertou!' : '⚡ Os mais rápidos');
        $('boardCount').textContent = n > 1 ? n + ' acertaram' : '';
        var list = $('boardList');
        list.replaceChildren();
        if (!n) {
            list.className = 'board-list none';
            var no = document.createElement('li');
            no.className = 'board-none';
            no.textContent = '😅 Ninguém acertou essa!';
            list.appendChild(no);
            return;
        }
        fillBoard(winners.map(function (w) {
            var ms = times[w.id];
            return { id: w.id, name: w.name, time: isFinite(ms) ? (Math.min(V.seconds * 1000, ms) / 1000).toFixed(2).replace('.', ',') + ' s' : '', pts: '+' + w.pts };
        }));
    }

    // ---------- Demonstração: a TV joga sozinha na entrada para chamar gente ----------
    // Usa músicas só dela (d: 1), que nunca caem na partida, e jogadores inventados.
    // Nada daqui vai para o banco nem para o placar. Quem entra pelo QR já aparece na tela.
    function toggleDemo() {
        if (demoOn) { stopDemo(); buttons(); return; }
        if (phase !== 'lobby' || !DEMO.length) return;
        stopBg();
        demoOn = true;
        $('quizStage').classList.add('demo');
        $('quizDemoBtn').textContent = '⏹ Parar demonstração';
        buttons();
        demoRound();
    }

    function stopDemo() {
        demoToken += 1;
        demoTimers.forEach(clearTimeout);
        demoTimers = [];
        if (!demoOn) return;
        demoOn = false;
        audio.pause();
        $('quizStage').classList.remove('demo');
        $('quizDemoBtn').textContent = '📺 Demonstração';
    }

    function demoLater(fn, ms) {
        var token = demoToken;
        demoTimers.push(setTimeout(function () { if (demoOn && token === demoToken) fn(); }, ms));
    }

    // ---------- Só música: toca de fundo na entrada, sem mostrar nada ----------
    // Toca músicas do jogo e risca cada uma da lista, para não cair na partida. Para não gastar a lista,
    // só pega novas até juntar BG_POOL fora da partida (já tocadas ou da demonstração); daí em diante repete essas.
    function toggleBg() {
        if (bgOn) { stopBg(); return; }
        if (phase !== 'lobby') return;
        if (demoOn) { stopDemo(); buttons(); }
        bgOn = true;
        bgToken += 1;
        var token = bgToken;
        bgButton();
        hideTitle();
        // Toca um silêncio já no toque do botão: o Safari só libera o som assim.
        audio.volume = BG_VOLUME;
        audio.src = BG_SILENCE;
        var p = audio.play();
        if (p && p.catch) p.catch(function () {});
        lobbyReady.then(function () { if (bgOn && token === bgToken) { bgDeck = []; bgSong(null, 0); } });
    }

    function stopBg() {
        if (!bgOn) return;
        bgOn = false;
        bgToken += 1;
        clearInterval(bgTimer);
        audio.onended = audio.onerror = audio.onpause = null;
        audio.pause();
        audio.volume = 1;
        bgButton();
    }

    function bgButton() {
        var b = $('quizBgBtn');
        b.textContent = bgOn ? '⏸ Pausar música' : '🎧 Só música';
        b.setAttribute('aria-pressed', bgOn ? 'true' : 'false');
        b.classList.toggle('on', bgOn);
    }

    function bgPick() {
        if (!bgDeck.length) {
            var free = DEMO.concat(SONGS.filter(wasPlayed));
            var fresh = shuffle(songsLeft()).slice(0, Math.max(0, BG_POOL - free.length));
            bgDeck = shuffle(free.concat(fresh));
            // As que acabaram de tocar vão para o fim da nova volta.
            bgDeck = bgDeck.filter(function (s) { return bgLast.indexOf(s) === -1; }).concat(bgDeck.filter(function (s) { return bgLast.indexOf(s) !== -1; }));
        }
        return bgDeck.shift() || null;
    }

    // Acha a próxima música e já deixa o trecho carregado, para emendar sem silêncio.
    function bgFind() {
        var s = bgPick();
        if (!s) return Promise.resolve(null);
        return sungTrack(s).then(function (url) {
            if (!url) return null;
            var cache = new Audio();
            cache.preload = 'auto';
            cache.src = url;
            return { song: s, url: url, cache: cache };
        }, function () { return null; });
    }

    function bgSong(ready, fails) {
        clearInterval(bgTimer);
        audio.onended = audio.onerror = audio.onpause = null;
        bgToken += 1;
        var token = bgToken;
        var alive = function () { return bgOn && token === bgToken; };
        var over = false;
        var again = function () {
            if (over || !alive()) return;
            over = true;
            clearInterval(bgTimer);
            // Internet fora: espera um pouco e continua tentando, sem ninguém precisar tocar em nada.
            setTimeout(function () { if (alive()) bgSong(null, fails + 1); }, fails < 5 ? 300 : 8000);
        };
        (ready || bgFind()).then(function (got) {
            if (!alive()) return;
            if (!got) { again(); return; }
            var coming = null;
            var goOn = function () {
                if (over || !alive()) return;
                over = true;
                bgSong(coming, 0);
            };
            var lastAt = -1;
            var still = 0;
            var began = false;
            audio.onended = goOn;
            audio.onerror = again;
            audio.src = got.url;
            var start = function () {
                if (began || !alive()) return;
                began = true;
                if (!got.song.d) { markPlayed(got.song); renderLeft(); }
                bgLast.push(got.song);
                if (bgLast.length > 40) bgLast.shift();
                // Pausa vinda de fora (teclado, controle, fone): o botão acompanha.
                audio.onpause = function () { if (alive() && !audio.ended && !over) stopBg(); };
            };
            var p = audio.play();
            if (p && p.then) p.then(start, function (err) {
                if (!alive()) return;
                if (err && err.name === 'NotAllowedError') { stopBg(); TV().showToast('Toque em Só música de novo para liberar o som', 'error'); return; }
                again();
            });
            else start();
            bgTimer = setInterval(function () {
                if (!alive()) return;
                var at = audio.currentTime;
                still = at === lastAt ? still + 1 : 0;
                lastAt = at;
                if (still >= 12) { again(); return; }
                if (!coming && isFinite(audio.duration) && audio.duration - at < 10) coming = bgFind();
            }, 1000);
        });
    }

    // O computador e o celular mostram o que está tocando: aqui aparece só o nome do jogo, nunca o da música.
    function hideTitle() {
        try {
            navigator.mediaSession.metadata = new window.MediaMetadata({ title: 'Karaokê', artist: 'Qual é a Música' });
        } catch (e) {}
    }

    function demoRound() {
        demoTimers.forEach(clearTimeout);
        demoTimers = [];
        demoToken += 1;
        var token = demoToken;
        if (!demoDeck.length) demoDeck = shuffle(DEMO.slice());
        var song = demoDeck.shift();
        audioById(song).then(function (found) {
            if (!demoOn || token !== demoToken) return;
            if (!found) { demoLater(demoRound, 4000); return; }
            var opts = shuffle([song].concat(shuffle(DEMO.filter(function (x) { return x !== song; })).slice(0, 3)));
            audio.src = found.preview;
            var p = audio.play();
            if (p && p.catch) p.catch(function () {});
            $('demoQuestion').textContent = 'Qual é a música?';
            var list = $('demoOptions');
            list.replaceChildren();
            opts.forEach(function (o, i) {
                var li = document.createElement('li');
                li.className = 'opt opt-' + i;
                var letter = document.createElement('b');
                letter.textContent = 'ABCD'[i];
                var txt = document.createElement('span');
                txt.textContent = o.t;
                var art = document.createElement('small');
                art.textContent = o.a;
                txt.appendChild(art);
                li.append(letter, txt);
                list.appendChild(li);
            });
            var bar = $('demoTimerFill');
            bar.style.transition = 'none';
            bar.style.width = '100%';
            void bar.offsetWidth;
            bar.style.transition = 'width ' + DEMO_SECONDS + 's linear';
            bar.style.width = '0%';
            var row = $('demoAnswers');
            row.replaceChildren();
            var at = 2 + Math.random() * 2;
            var who = shuffle(DEMO_NAMES.slice()).slice(0, 3).map(function (name) {
                var r = { name: name, secs: at };
                at += 0.8 + Math.random() * 2.4;
                return r;
            });
            who.forEach(function (r) { demoLater(function () { demoChip(row, r.name + ' já respondeu!', ''); }, r.secs * 1000); });
            demoLater(function () {
                $('demoQuestion').textContent = 'Era essa! Os mais rápidos:';
                Array.prototype.forEach.call(list.children, function (li, i) { li.classList.add(opts[i] === song ? 'right' : 'wrong'); });
                row.replaceChildren();
                who.forEach(function (r, i) { demoChip(row, ['🥇', '🥈', '🥉'][i] + ' ' + r.name + ' · ' + r.secs.toFixed(1).replace('.', ',') + ' s', 'm' + (i + 1)); });
                demoLater(demoRound, 7000);
            }, DEMO_SECONDS * 1000);
        });
    }

    function demoChip(row, text, cls) {
        var c = document.createElement('span');
        c.className = 'demo-chip ' + cls;
        c.textContent = text;
        row.appendChild(c);
    }

    // ---------- A partida: pontos de cada pessoa ----------
    function scoreMatch(winners, times) {
        Object.keys(answers).forEach(function (pid) {
            if (!match.players[pid]) match.players[pid] = { id: pid, name: '', points: 0, hits: 0, ms: 0, songs: [] };
            match.players[pid].name = U.cleanName((answers[pid] || {}).name || 'Jogador') || 'Jogador';
        });
        winners.forEach(function (w) {
            var p = match.players[w.id];
            p.points += w.pts;
            p.hits += 1;
            p.ms += isFinite(times[w.id]) ? times[w.id] : V.seconds * 1000;
            p.songs.push(round.song);
        });
        Modes().setMatchBoard(ranking());
    }

    // Do primeiro ao último. Empate nos pontos: ganha quem acertou mais e, depois, quem foi mais rápido no total.
    function ranking() {
        var rows = Object.keys(match ? match.players : {}).map(function (id) { return match.players[id]; });
        var cmp = function (a, b) { return b.points - a.points || b.hits - a.hits || a.ms - b.ms; };
        rows.sort(cmp);
        rows.forEach(function (r, i) { r.place = i && cmp(rows[i - 1], r) === 0 ? rows[i - 1].place : i + 1; });
        return rows;
    }

    // O que os celulares mostram: posição, nome e pontos (sem foto, que cada celular já tem).
    function publicBoard() {
        return ranking().slice(0, 60).map(function (r) {
            return { id: r.id, name: r.name, points: r.points, hits: r.hits, place: r.place };
        });
    }

    function endMatch() {
        var rows = ranking();
        var scored = rows.filter(function (r) { return r.points > 0; });
        var champs = scored.filter(function (r) { return r.place === 1; });
        var best = champs[0];
        TV().ref().child('quiz').set({
            variant: V.id,
            phase: 'end',
            round: totalRounds(),
            total: totalRounds(),
            top: scored.slice(0, 3).map(function (r) { return { name: r.name, points: r.points }; }),
            board: publicBoard(),
            champs: champs.map(function (r) { return r.id; }),
            songs: best ? best.songs.map(function (x) { return x.t + ' — ' + x.a; }) : []
        });
        keepPhotos(TV().participants());
        setStage('end', []);
        $('quizStage').classList.add('party');
        renderPodium(scored, champs);
        startParty(champs);
    }

    // ---------- Pódio ----------
    function renderPodium(rows, champs) {
        var tie = champs.length > 1;
        $('podiumEyebrow').textContent = !champs.length ? 'Fim de jogo' : tie ? 'Empate no primeiro lugar!' : 'Quem ganhou';
        $('podiumNobody').hidden = !!champs.length;
        var steps = $('podiumSteps');
        steps.replaceChildren();
        steps.classList.toggle('tie', tie);
        var shown = rows.slice(0, 3);
        shown.forEach(function (r, i) {
            var champ = r.place === 1;
            var col = document.createElement('div');
            col.className = 'pod pod-' + (i + 1) + (champ ? ' champ' : '');
            var wrap = document.createElement('div');
            wrap.className = 'pod-photo';
            var av = document.createElement('div');
            av.className = 'pod-av';
            personAvatar(av, r.id, r.name);
            wrap.appendChild(av);
            if (champ) {
                var crown = document.createElement('span');
                crown.className = 'pod-crown';
                crown.textContent = '👑';
                wrap.appendChild(crown);
            }
            var nm = document.createElement('div');
            nm.className = 'pod-name';
            nm.textContent = r.name;
            var pts = document.createElement('div');
            pts.className = 'pod-pts';
            pts.textContent = r.points + ' pts';
            var hits = document.createElement('div');
            hits.className = 'pod-hits';
            hits.textContent = r.hits + ' de ' + match.songs.length + (match.songs.length === 1 ? ' música' : ' músicas');
            var block = document.createElement('div');
            block.className = 'pod-block';
            block.textContent = r.place + 'º';
            col.append(wrap, nm, pts, hits, block);
            steps.appendChild(col);
        });
        var rest = $('podiumRest');
        rest.replaceChildren();
        rows.slice(shown.length, shown.length + 7).forEach(function (r) {
            var chip = document.createElement('span');
            chip.className = 'duel-chip';
            var av = document.createElement('span');
            av.className = 'chip-av';
            personAvatar(av, r.id, r.name);
            var nm = document.createElement('span');
            nm.textContent = r.place + 'º ' + r.name + ' · ' + r.points;
            chip.append(av, nm);
            rest.appendChild(chip);
        });
        if (rows.length > shown.length + 7) {
            var more = document.createElement('span');
            more.className = 'lobby-more';
            more.textContent = 'e mais ' + (rows.length - shown.length - 7);
            rest.appendChild(more);
        }
    }

    // ---------- Festa: confete e as músicas que a pessoa campeã acertou, cantadas ----------
    function startParty(champs) {
        var mine = [];
        champs.forEach(function (c) { mine = mine.concat(c.songs); });
        var others = match.songs.filter(function (x) { return mine.indexOf(x) === -1; });
        var list = shuffle(mine.slice()).concat(shuffle(others));
        var own = mine.length;
        partyOn = true;
        var token = match;
        var at = 0;
        var fails = 0;
        var started = Date.now();
        var burst = function () {
            if (!partyOn || token !== match) return;
            TV().confettiOn($('quizConfetti'), 4200);
            partyTimer = setTimeout(burst, Date.now() - started < 60000 ? 5200 : 15000);
        };
        if (champs.length) burst();
        $('podiumSong').textContent = '';
        var song = function () {
            if (!partyOn || token !== match || !list.length || fails > list.length + 3) return;
            // Toca primeiro as que a pessoa acertou; as outras da partida só entram se alguma falhar.
            var limit = own && fails < own ? own : list.length;
            var s = list[at % limit];
            at += 1;
            sungTrack(s).then(function (url) {
                if (!partyOn || token !== match) return;
                if (!url) { fails += 1; song(); return; }
                audio.src = url;
                audio.onended = song;
                audio.onerror = function () { audio.onended = audio.onerror = null; fails += 1; song(); };
                $('podiumSong').textContent = '🎶 ' + s.t + ' · ' + s.a;
                var p = audio.play();
                if (p && p.then) p.then(function () { fails = 0; }).catch(function () {});
            });
        };
        song();
    }

    // Na festa toca a gravação com voz, quando existe. O endereço é pedido na hora porque vence.
    function sungTrack(s) {
        return deezerTrack(s.o || s.i).then(function (t) {
            if (t && t.preview) return t.preview;
            return s.o && s.i ? deezerTrack(s.i).then(function (k) { return (k && k.preview) || null; }) : null;
        });
    }

    function stopParty() {
        partyOn = false;
        clearTimeout(partyTimer);
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
    }

    function fillBoard(rows) {
        var n = rows.length;
        var list = $('boardList');
        list.replaceChildren();
        list.className = 'board-list ' + (n <= 5 ? 'c1' : n <= 10 ? 'c2' : 'c3');
        var shown = n > BOARD_MAX ? BOARD_MAX - 1 : n;
        rows.slice(0, shown).forEach(function (row, i) {
            var li = document.createElement('li');
            li.className = 'board-row' + (i < 3 ? ' top top-' + (i + 1) : '');
            li.style.animationDelay = (0.15 + i * 0.12) + 's';
            var pos = document.createElement('b');
            pos.className = 'board-pos';
            pos.textContent = (i + 1) + 'º';
            var av = document.createElement('span');
            av.className = 'board-av';
            personAvatar(av, row.id, row.name);
            var nm = document.createElement('span');
            nm.className = 'board-name';
            nm.textContent = row.name;
            var tm = document.createElement('span');
            tm.className = 'board-time';
            tm.textContent = row.time;
            var pts = document.createElement('span');
            pts.className = 'board-pts';
            pts.textContent = row.pts;
            li.append(pos, av, nm, tm, pts);
            list.appendChild(li);
        });
        if (n > shown) {
            var more = document.createElement('li');
            more.className = 'board-row board-more';
            more.textContent = 'e mais ' + (n - shown);
            list.appendChild(more);
        }
    }

    // A foto é a que a pessoa tirou ao entrar. Sem foto, a inicial do nome.
    function personAvatar(node, id, name) {
        var now = (TV().participants() || {})[id];
        TV().fillAvatar(node, (now && now.photo) || photos[id], (Array.from(name)[0] || '?').toUpperCase());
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

    // O título tem que bater de verdade (não só "conter"): "Você" não pode casar com qualquer
    // música que tenha "você" no nome. Vale o título inteiro ou um pedaço entre parênteses ou após " - ".
    function titleOk(trackTitle, wanted) {
        if (/ \/ |medley|pot-?pourri/i.test(trackTitle || '')) return false;   // várias músicas juntas
        var parts = [trackTitle].concat(String(trackTitle || '').split(/[()\[\]]| - | – /));
        return parts.some(function (p) {
            var n = norm(p);
            return n && (n === wanted || (wanted.length >= 10 && n.indexOf(wanted) !== -1));
        });
    }

    var ARTIST_STOP = { the: 1, os: 1, as: 1, o: 1, a: 1, grupo: 1, banda: 1, mc: 1, dj: 1, trio: 1, de: 1, do: 1, da: 1, e: 1 };
    function artistKey(artist) {
        var words = norm(artist).split(' ').filter(function (w) { return w.length >= 3 && !ARTIST_STOP[w]; });
        return words[0] || norm(artist);
    }

    // A versão sem voz só vale se disser de quem é a música (ex.: "Originally Performed by ...").
    // Sem isso, pode ser outra música com o mesmo nome; aí toca a gravação original do cantor.
    function findAudio(song) {
        var title = norm(song.t);
        var who = artistKey(song.a);
        var byArtist = function (t) { return t.artist && norm(t.artist.name).indexOf(who) !== -1; };
        var original = Promise.all([
            deezer('artist:"' + song.a + '" track:"' + song.t + '"'),
            deezer(song.t + ' ' + song.a)
        ]).then(function (lists) {
            var all = lists[0].concat(lists[1]).filter(function (t) { return t.preview && titleOk(t.title, title) && byArtist(t); });
            return all.filter(function (t) { return !VERSION_RE.test(t.title); })[0] || null;
        });
        var instrumental = Promise.all([
            deezer(song.t + ' ' + song.a + ' karaoke'),
            deezer(song.t + ' ' + song.a + ' instrumental'),
            deezer(song.t + ' karaoke')
        ]).then(function (lists) {
            var all = lists[0].concat(lists[1], lists[2]);
            var ok = all.filter(function (t) {
                if (!t.preview || !titleOk(t.title, title)) return false;
                var label = (t.title || '') + ' ' + (t.album && t.album.title || '') + ' ' + (t.artist && t.artist.name || '');
                return VERSION_RE.test(label) && !VOCAL_RE.test(label) && norm(label).indexOf(who) !== -1;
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
                origId: orig ? orig.id : null,
                instId: inst ? inst.id : null,
                trackTitle: pick.title || '',
                trackArtist: (pick.artist && pick.artist.name) || '',
                album: (pick.album && pick.album.title) || '',
                cover: coverFrom && coverFrom.album ? (coverFrom.album.cover_xl || coverFrom.album.cover_big || coverFrom.album.cover_medium || null) : null
            };
        });
    }

    window.KaraokeFindAudio = findAudio;

    // Cada música da lista guarda o número da faixa certa no Deezer, conferido uma vez
    // (i = versão sem voz do cantor certo, o = gravação original). O jogo pede essa faixa
    // direto, sem buscar na hora, então não toca música de outro artista.
    function deezerTrack(id) {
        if (typeof window.__deezerTrackStub === 'function') return Promise.resolve(window.__deezerTrackStub(id));
        return new Promise(function (resolve) {
            var cb = 'dzt' + Date.now().toString(36) + Math.floor(Math.random() * 1e6);
            var tag = document.createElement('script');
            var timer = setTimeout(function () { done(null); }, 8000);
            function done(data) {
                clearTimeout(timer);
                try { delete window[cb]; } catch (e) { window[cb] = undefined; }
                tag.remove();
                resolve(data && data.id && !data.error ? data : null);
            }
            window[cb] = done;
            tag.onerror = function () { done(null); };
            tag.src = 'https://api.deezer.com/track/' + encodeURIComponent(id) + '?output=jsonp&callback=' + cb;
            document.head.appendChild(tag);
        });
    }

    function audioById(song) {
        var playId = song.i || song.o;
        if (!playId) return Promise.resolve(null);
        return Promise.all([
            deezerTrack(playId),
            song.i && song.o ? deezerTrack(song.o) : Promise.resolve(null)
        ]).then(function (res) {
            var play = res[0];
            var orig = res[1];
            if (!play || !play.preview) {
                if (!orig || !orig.preview) return null;
                play = orig;
            }
            var coverFrom = orig || play;
            var al = coverFrom.album || {};
            return { preview: play.preview, instrumental: !!song.i && play !== orig, other: orig && orig.preview && play !== orig ? orig.preview : null, otherInstrumental: false, cover: al.cover_xl || al.cover_big || al.cover_medium || null };
        });
    }

    function shuffle(a) {
        for (var i = a.length - 1; i > 0; i--) {
            var j = Math.floor(Math.random() * (i + 1));
            var t = a[i]; a[i] = a[j]; a[j] = t;
        }
        return a;
    }

    Object.keys(VARIANTS).forEach(function (id) {
        var v = VARIANTS[id];
        window.KaraokeModes.register({
            id: id,
            name: v.name,
            icon: v.icon,
            start: function () { start(id); },
            stop: stop,
            next: next,
            reveal: reveal,
            waiting: function () { return phase === 'lobby'; }
        });
    });

    if ($('quizStart')) $('quizStart').addEventListener('click', beginGame);
    if ($('quizDemoBtn')) {
        $('quizDemoBtn').hidden = !DEMO.length;
        $('quizDemoBtn').addEventListener('click', toggleDemo);
    }
    if ($('quizBgBtn')) $('quizBgBtn').addEventListener('click', toggleBg);
    document.querySelectorAll('#quizRounds [data-rounds]').forEach(function (b) {
        b.addEventListener('click', function () { pickRounds(Number(b.getAttribute('data-rounds'))); });
    });
    // Setas trocam o número de rodadas na tela de entrada.
    document.addEventListener('keydown', function (e) {
        if (phase !== 'lobby' || !$('modeMenu').hidden || !$('resetDialog').hidden) return;
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        var i = ROUND_CHOICES.indexOf(rounds) + (e.key === 'ArrowRight' ? 1 : -1);
        pickRounds(ROUND_CHOICES[Math.max(0, Math.min(ROUND_CHOICES.length - 1, i))]);
    });

    window.KaraokeQuizTV = { _find: findAudio, _norm: norm };
})();
