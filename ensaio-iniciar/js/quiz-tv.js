// Jogos de adivinhar na TV: "Qual é a Música", "Quem Canta Essa" e "Cantarola".
// Os dois primeiros tocam a prévia de 30 segundos do Deezer (instrumental ou karaokê quando existe).
// No Cantarola não toca nada: o celular de uma pessoa mostra a música em segredo e ela cantarola.
(function () {
    'use strict';

    var U = window.KaraokeUtil;
    var SONGS = (window.KARAOKE_MUSICAS || []).filter(function (x) { return x.i || x.o; });
    var ROUNDS = 10;
    var NIGHT_MS = 12 * 60 * 60 * 1000;   // "mesma noite": não repete por 12 horas
    var played = {};
    var REVEAL_SECONDS = 9;
    var LOBBY_MAX = 12;

    var VARIANTS = {
        quiz: { id: 'quiz', name: 'Qual é a Música', icon: '🎵', audio: true, lobby: true, seconds: 25, question: 'Qual é a música?' },
        artist: { id: 'artist', name: 'Quem Canta Essa', icon: '🎙️', audio: true, seconds: 25, question: 'Quem canta essa?' },
        hum: { id: 'hum', name: 'Cantarola', icon: '🎶', audio: false, seconds: 40, question: 'Que música é essa?' }
    };

    var V = null;              // variante ativa
    var deck = [];
    var roundNo = 0;
    var round = null;
    var phase = 'idle';        // idle | lobby | loading | playing | reveal | end
    var tickTimer = null;
    var phaseTimer = null;
    var answers = {};
    var answersRef = null;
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
        // A sala lembra as músicas que já tocaram hoje para não repetir.
        var ready = new Promise(function (resolve) {
            var guard = setTimeout(resolve, 3000);
            var done = function () { clearTimeout(guard); resolve(); };
            TV().ref().child('played').once('value').then(function (snap) {
                played = snap.val() || {};
                done();
            }).catch(done);
        });
        if (V.lobby) { lobbyReady = ready; openLobby(); return; }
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

    function wasPlayed(song) {
        var at = Number(played[songKey(song)]) || 0;
        return at && Date.now() - at < NIGHT_MS;
    }

    function freshDeck() {
        var left = SONGS.filter(function (s) { return !wasPlayed(s); });
        if (left.length < ROUNDS) {
            // Tocou quase tudo: começa a lista de novo.
            played = {};
            TV().ref().child('played').remove();
            left = SONGS.slice();
        }
        return shuffle(left);
    }

    function markPlayed(song) {
        var key = songKey(song);
        played[key] = Date.now();
        TV().ref().child('played/' + key).set(played[key]);
    }

    function stop() {
        clearTimers();
        audio.pause();
        closeLobby();
        if (answersRef) answersRef.off();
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
        else Modes().setButtons({ label: 'Próxima música', icon: '⏭' }, null);
    }

    function next() {
        if (!V || phase === 'loading') return;
        if (phase === 'lobby') { beginGame(); return; }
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
        if (!deck.length) deck = freshDeck();
        var song = deck.shift();
        markPlayed(song);
        return song;
    }

    function loadRound(tries) {
        var song = pickSong();
        var variant = V;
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
        var hid = hummerOrder.shift();
        var p = people[hid] || {};
        startRound(pickSong(), null, { id: hid, name: U.cleanName(p.name || 'Alguém') || 'Alguém', photo: U.safeDataImage(p.photo) || null });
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
        shuffle(SONGS.filter(function (s) { return s !== song && s.t !== song.t; })).forEach(function (s) {
            if (opts.length < 4) opts.push(s);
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
        var go = function () {
            if (!V || !round) return;
            round.startAt = Date.now();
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
        });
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
        if (phase !== 'playing' || !round) { next(); return; }
        phase = 'reveal';
        clearTimers();
        var r = round;
        var winners = [];
        Object.keys(answers).forEach(function (pid) {
            if (r.hummer && pid === r.hummer.id) return;
            var a = answers[pid] || {};
            if (Number(a.choice) !== r.correct) return;
            var secs = Math.max(0, Math.min(V.seconds, (Number(a.ms) || V.seconds * 1000) / 1000));
            var pts = Math.round(100 - 50 * (secs / V.seconds));
            winners.push({ id: pid, name: U.cleanName(a.name || 'Jogador') || 'Jogador', pts: pts });
        });
        winners.sort(function (a, b) { return b.pts - a.pts; });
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
        setStage('reveal', { winners: winners, hummerPts: hummerPts });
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
