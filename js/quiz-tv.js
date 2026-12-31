// Jogos de adivinhar na TV: "Qual é a Música", "Quem Canta Essa" e "Cantarola".
// Os dois primeiros tocam a prévia de 30 segundos do Deezer (instrumental ou karaokê quando existe).
// No Cantarola não toca nada: o celular de uma pessoa mostra a música em segredo e ela cantarola.
(function () {
    'use strict';

    var U = window.KaraokeUtil;
    var SONGS = (window.KARAOKE_MUSICAS || []).filter(function (x) { return x.i || x.o; });
    var ROUNDS = 10;
    var played = {};           // músicas que já tocaram nesta sala: não voltam até alguém tocar em Repetir músicas
    var REVEAL_SECONDS = 9;
    var LOBBY_MAX = 12;
    var BOARD_MAX = 18;
    var POP_GAP = 450;         // espaço entre dois avisos de "já respondeu"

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
        TV().ref().update({ mode: V.id, quiz: null });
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
        lobbyAt = Date.now();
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
        if (lobbyRef) { lobbyRef.off('value', lobbyCb); lobbyRef = null; }
        $('quizLobby').hidden = true;
        $('quizStage').classList.remove('lobby');
    }

    function renderLobby(people) {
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
        var variant = V;
        closeLobby();
        phase = 'loading';
        buttons();
        setStage('loading');
        lobbyReady.then(function () {
            if (V !== variant || phase !== 'loading') return;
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

    function freshDeck() { return shuffle(songsLeft()); }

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
            : n === 1 ? 'Só 1 música ainda não tocou.' : n + ' músicas ainda não tocaram.';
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
        $('quizStage').classList.remove('ranking', 'final-board');
        $('quizStage').hidden = true;
        phase = 'idle';
        V = null;
    }

    function clearTimers() {
        clearInterval(tickTimer);
        clearTimeout(phaseTimer);
    }

    function buttons() {
        if (phase === 'lobby') Modes().setButtons({ label: 'Iniciar', icon: '▶' }, null);
        else if (phase === 'playing') Modes().setButtons({ label: 'Pular música', icon: '⏭' }, { label: 'Revelar', icon: '👀' });
        else if (phase === 'end') Modes().setButtons({ label: 'Jogar de novo', icon: '🔁' }, null);
        else if (phase === 'empty') Modes().setButtons({ label: 'Ver placar', icon: '🏆' }, { label: 'Repetir músicas', icon: '🔁' });
        else Modes().setButtons({ label: 'Próxima música', icon: '⏭' }, null);
    }

    function next() {
        if (!V || phase === 'loading') return;
        if (phase === 'lobby') { beginGame(); return; }
        if (phase === 'empty') { clearTimers(); finish(); return; }
        if (phase === 'end') roundNo = 0;
        clearTimers();
        audio.pause();
        if (roundNo >= ROUNDS) { finish(); return; }
        roundNo += 1;
        phase = 'loading';
        buttons();
        setStage('loading');
        if (V.audio) loadRound(0); else startHum();
    }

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
            startRound(song, found, null);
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

    function startRound(song, found, hummer) {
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
        clearPops();
        var go = function () {
            if (!V || !round) return;
            round.startAt = Date.now();
            markPlayed(song);   // só conta como tocada quando o som começou
            phase = 'playing';
            buttons();
            setStage('playing');
            var data = {
                id: round.id,
                variant: V.id,
                phase: 'playing',
                round: roundNo,
                total: ROUNDS,
                seconds: V.seconds,
                question: questionText(),
                options: round.options.map(function (o) { return o.a ? o.t + ' — ' + o.a : o.t; }),
                startedAt: round.startAt
            };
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
        var started = audio.play();
        if (started && started.then) {
            started.then(go).catch(function () {
                failRound('Toque em Próxima música para liberar o som.');
            });
        } else {
            go();
        }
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
            var n = Object.keys(answers).length;
            $('quizAnswered').textContent = n + (n === 1 ? ' resposta' : ' respostas');
            announceAnswers();
        });
    }

    // ---------- "Ramon já respondeu!": sobe na TV na hora do toque, sem dizer se acertou ----------
    function announceAnswers() {
        if (!V || !V.board || phase !== 'playing') return;
        Object.keys(answers).filter(function (pid) { return !popSeen[pid]; }).sort(function (a, b) {
            return answerMs(answers[a]) - answerMs(answers[b]);
        }).forEach(function (pid) {
            popSeen[pid] = true;
            popQueue.push(pid);
        });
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

    function answerMs(a) {
        var ms = Number(a && a.ms);
        return ms > 0 ? ms : Infinity;
    }

    function tick() {
        if (phase !== 'playing') return;
        var elapsed = (Date.now() - round.startAt) / 1000;
        var left = Math.max(0, V.seconds - elapsed);
        $('quizTimerFill').style.width = (100 * left / V.seconds) + '%';
        $('quizTimerFill').classList.toggle('urgent', left <= 5);
        if (left <= 0) reveal();
    }

    function reveal() {
        if (!V || phase === 'lobby') return;
        if (phase === 'empty') { repeatSongs(); return; }
        if (phase !== 'playing' || !round) { next(); return; }
        phase = 'reveal';
        clearTimers();
        var r = round;
        var winners = [];
        var times = {};
        clearPops();
        Object.keys(answers).forEach(function (pid) {
            if (r.hummer && pid === r.hummer.id) return;
            var a = answers[pid] || {};
            if (Number(a.choice) !== r.correct) return;
            var secs = Math.max(0, Math.min(V.seconds, (Number(a.ms) || V.seconds * 1000) / 1000));
            var pts = Math.round(100 - 50 * (secs / V.seconds));
            winners.push({ id: pid, name: U.cleanName(a.name || 'Jogador') || 'Jogador', pts: pts });
            times[pid] = answerMs(a);
        });
        winners.sort(function (a, b) { return b.pts - a.pts || (times[a.id] === times[b.id] ? 0 : times[a.id] - times[b.id]); });
        winners.forEach(function (w) { Modes().addPoints(w.name, w.pts); });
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
            winners: winners.slice(0, 20)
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
        $('quizStage').classList.remove('ranking', 'final-board');
        opts.replaceChildren();
        var prefix = V ? V.icon + ' ' + V.name + ' · ' : '';
        $('quizRound').textContent = prefix + 'Rodada ' + Math.min(ROUNDS, Math.max(1, roundNo)) + ' de ' + ROUNDS;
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
            if (V.board && rows.length) renderFinalBoard(rows);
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
            return { id: w.id, name: w.name, time: isFinite(ms) ? (Math.min(V.seconds * 1000, ms) / 1000).toFixed(1).replace('.', ',') + ' s' : '', pts: '+' + w.pts };
        }));
    }

    // Fim da partida: o placar geral no mesmo formato grande.
    function renderFinalBoard(rows) {
        $('quizStage').classList.add('ranking', 'final-board');
        $('boardTitle').textContent = '🏆 Placar dos jogos';
        $('boardCount').textContent = 'Jogar de novo começa outra partida';
        fillBoard(rows.map(function (row) { return { name: row.name, time: '', pts: row.points + ' pts' }; }));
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

    function personAvatar(node, id, name) {
        // A foto é a que a pessoa já tirou ao entrar. Sem foto, a inicial do nome.
        var people = TV().participants() || {};
        if (!id) id = Object.keys(people).filter(function (k) { return U.cleanName(people[k] && people[k].name) === name; })[0];
        var p = (id && people[id]) || {};
        TV().fillAvatar(node, p.photo, (Array.from(name)[0] || '?').toUpperCase());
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
            if (!play || !play.preview) return null;
            var coverFrom = res[1] || play;
            var al = coverFrom.album || {};
            return { preview: play.preview, instrumental: !!song.i, cover: al.cover_xl || al.cover_big || al.cover_medium || null };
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

    window.KaraokeQuizTV = { _find: findAudio, _norm: norm };
})();
