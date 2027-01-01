(function () {
    'use strict';

    var U = window.KaraokeUtil;
    var CFG = window.KARAOKE;
    var Votacao = window.KaraokeVotacao;
    var db;
    var gameRef;
    var currentSinger = null;
    var applauseTotal = 0;
    var photos = [];
    var ytPlayer = null;
    var playerToken = 0;
    var ytApiPromise = null;
    var wantedVideoId = null;
    var loadedVideoId = null;
    var hasPlayed = false;
    var votingActive = false;
    var voteTick = null;
    var votingTimer = null;
    var slideTimer = null;
    var endingVote = false;
    var overlayOpen = false;
    var toastTimer = null;
    var introTimer = null;
    var introShowing = false;
    var resultShowing = false;
    var pendingLoad = null;
    var lastResultSeen = null;
    var resultTimer = null;
    var lastIntroId = null;
    var participantsN = 0;
    var participantsMap = {};
    var applauseBy = {};
    var lastScores = null;
    var lastVoting = null;
    var serverOffset = 0;
    var allVotedAt = 0;
    var EARLY_MIN = 6;      // segundos mínimos de votação aberta
    var EARLY_GRACE = 3;    // depois que todos votam, tempo para mudar de ideia

    document.addEventListener('DOMContentLoaded', init);
    document.addEventListener('visibilitychange', function () {
        if (!document.hidden && overlayOpen && !endingVote && voteTick) voteTick();
    });

    function init() {
        document.getElementById('startBtn').addEventListener('click', startApp);
        document.getElementById('btnPlay').addEventListener('click', togglePlay);
        document.getElementById('btnFullscreen').addEventListener('click', toggleFullscreen);
        initUx();
        document.getElementById('btnVote').addEventListener('click', startVoting);
        document.getElementById('btnSkip').addEventListener('click', skipSinger);
        document.getElementById('btnReset').addEventListener('click', resetAll);
        document.getElementById('playOverlayBtn').addEventListener('click', playVideo);
        // Clique direto no vídeo (no anúncio ou no play do YouTube): some o nosso aviso.
        window.addEventListener('blur', function () {
            setTimeout(function () {
                var el = document.activeElement;
                if (el && el.tagName === 'IFRAME') hidePlayOverlay();
            }, 0);
        });
        document.getElementById('copyLink').addEventListener('click', copyLink);
        document.getElementById('btnStage').addEventListener('click', toggleStage);
        window.addEventListener('resize', fitFrame);
        if (window.ResizeObserver) new ResizeObserver(fitFrame).observe(document.getElementById('screenFit'));
        var de = document.documentElement;
        if (!de.requestFullscreen && !de.webkitRequestFullscreen) {
            document.body.classList.add('no-fs');
            document.getElementById('startFs').checked = false;
        }

        var sala = U.roomId();
        if (sala) {
            var badge = document.getElementById('roomBadge');
            badge.hidden = false;
            badge.textContent = 'Sala ' + sala;
        }

        if (typeof firebase === 'undefined') {
            document.getElementById('bootError').hidden = false;
            setStatus(false, 'Firebase não carregou');
            return;
        }
        initFirebase();
        document.getElementById('startBtn').focus();
    }

    function startApp() {
        document.getElementById('tutorial').classList.add('hidden');
        document.getElementById('app').classList.add('active');
        generateQR();
        var wantFs = document.getElementById('startFs').checked;
        try { localStorage.setItem('karaoke_fs', wantFs ? '1' : '0'); } catch (e) {}
        if (wantFs) enterFullscreen();
        try { if (localStorage.getItem('karaoke_palco') === '1') setStage(true); } catch (e) {}
        fitFrame();
        setTimeout(fitFrame, 300);
    }

    // A moldura do vídeo fica sempre em 16:9, do maior tamanho que cabe, em qualquer tela.
    function fitFrame() {
        var box = document.getElementById('screenFit');
        var frame = document.getElementById('videoWrapper');
        if (!box || !frame) return;
        var stacked = window.matchMedia && window.matchMedia('(max-width: 760px), (max-aspect-ratio: 4/5)').matches;
        if (stacked) {
            frame.style.width = '';
            frame.style.height = '';
        } else {
            var w = box.clientWidth;
            var h = box.clientHeight;
            if (!w || !h) return;
            var fw = Math.min(w, h * 16 / 9);
            frame.style.width = Math.floor(fw) + 'px';
            frame.style.height = Math.floor(fw * 9 / 16) + 'px';
        }
        resizePlayer();
    }

    function setStage(on) {
        document.body.classList.toggle('palco', !!on);
        var b = document.getElementById('btnStage');
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.querySelector('.lbl').textContent = on ? 'Mostrar fila' : 'Vídeo grande';
        try { localStorage.setItem('karaoke_palco', on ? '1' : '0'); } catch (e) {}
        setTimeout(fitFrame, 30);
    }

    function toggleStage() {
        setStage(!document.body.classList.contains('palco'));
    }

    // ---- UX da TV: tocar/pausar, atalhos, tela cheia, cursor, confirmações ----
    var isPlaying = false;
    var skipArmed = null;
    var idleTimer = null;

    function setPlaying(on) {
        isPlaying = !!on;
        var b = document.getElementById('btnPlay');
        b.setAttribute('aria-pressed', isPlaying ? 'true' : 'false');
        b.classList.toggle('playing', isPlaying);
        b.querySelector('.ic').textContent = isPlaying ? '⏸' : '▶';
        b.querySelector('.lbl').textContent = isPlaying ? 'Pausar' : 'Tocar';
    }

    function setVoteAttention(on) {
        document.getElementById('btnVote').classList.toggle('attention', !!on);
    }

    function togglePlay() {
        if (isPlaying) pauseVideo(); else playVideo();
    }

    function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement; }

    function enterFullscreen() {
        var el = document.documentElement;
        var fn = el.requestFullscreen || el.webkitRequestFullscreen;
        if (!fn) return;
        try { var r = fn.call(el); if (r && r.catch) r.catch(function () {}); } catch (e) {}
    }

    function toggleFullscreen() {
        if (fsElement()) {
            var ex = document.exitFullscreen || document.webkitExitFullscreen;
            if (ex) ex.call(document);
            try { localStorage.setItem('karaoke_fs', '0'); } catch (e) {}
        } else {
            enterFullscreen();
            try { localStorage.setItem('karaoke_fs', '1'); } catch (e) {}
        }
    }

    function onFsChange() {
        var on = !!fsElement();
        var b = document.getElementById('btnFullscreen');
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.querySelector('.lbl').textContent = on ? 'Sair da tela cheia' : 'Tela cheia';
        document.body.classList.toggle('fs', on);
        setTimeout(fitFrame, 150);
    }

    function wake() {
        document.body.classList.remove('idle');
        clearTimeout(idleTimer);
        idleTimer = setTimeout(function () { document.body.classList.add('idle'); }, 3000);
    }

    function disarmSkip() {
        if (!skipArmed) return;
        clearTimeout(skipArmed);
        skipArmed = null;
        var b = document.getElementById('btnSkip');
        b.classList.remove('armed');
        b.querySelector('.lbl').textContent = 'Pular';
    }

    function openReset() {
        var d = document.getElementById('resetDialog');
        var input = document.getElementById('resetInput');
        input.value = '';
        document.getElementById('resetConfirm').disabled = true;
        d.hidden = false;
        input.focus();
    }

    function closeReset() {
        document.getElementById('resetDialog').hidden = true;
        document.getElementById('btnReset').focus();
    }

    function initUx() {
        setPlaying(false);
        document.addEventListener('fullscreenchange', onFsChange);
        document.addEventListener('webkitfullscreenchange', onFsChange);
        ['mousemove', 'mousedown', 'touchstart', 'keydown'].forEach(function (ev) {
            document.addEventListener(ev, wake, { passive: true });
        });
        wake();
        var input = document.getElementById('resetInput');
        input.addEventListener('input', function () {
            document.getElementById('resetConfirm').disabled = input.value.trim().toUpperCase() !== 'APAGAR';
        });
        document.getElementById('resetCancel').addEventListener('click', closeReset);
        document.getElementById('resetForm').addEventListener('submit', function (e) {
            e.preventDefault();
            if (input.value.trim().toUpperCase() !== 'APAGAR') return;
            document.getElementById('resetDialog').hidden = true;
            doReset();
        });
        document.addEventListener('keydown', function (e) {
            if (!document.getElementById('resetDialog').hidden) {
                if (e.key === 'Escape') closeReset();
                return;
            }
            if (!document.getElementById('app').classList.contains('active')) return;
            var t = e.target;
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
            var k = e.key.toLowerCase();
            if (k === 'f') { e.preventDefault(); toggleFullscreen(); }
            else if ((k === ' ' || k === 'enter') && window.KaraokeModes && window.KaraokeModes.waiting()) {
                // Tela de entrada do jogo: Espaço ou OK do controle também iniciam.
                if (e.repeat) { e.preventDefault(); return; }
                if (t && (t.tagName === 'BUTTON' || t.tagName === 'A')) return;
                e.preventDefault(); window.KaraokeModes.next();
            }
            else if (k === ' ' || k === 'k') {
                if (t && t.tagName === 'BUTTON' && k === ' ') return;
                e.preventDefault(); togglePlay();
            }
            else if (k === 'm') { e.preventDefault(); if (window.KaraokeModes) window.KaraokeModes.openMenu(); }
            else if (quizOn() && (k === 'n' || k === 'v')) {
                e.preventDefault();
                if (k === 'n') window.KaraokeModes.next(); else window.KaraokeModes.reveal();
            }
            else if (k === 'v') { e.preventDefault(); startVoting(); }
            else if (k === 'n') { e.preventDefault(); skipSinger(); }
            else if (k === 'p') { e.preventDefault(); toggleStage(); }
        });
    }

    function initFirebase() {
        firebase.initializeApp(CFG.firebase);
        db = firebase.database();
        gameRef = db.ref(U.dbPath());
        db.ref('.info/connected').on('value', function (snap) {
            var on = snap.val() === true;
            setStatus(on, on ? 'Conectado' : 'Reconectando...');
        });
        // TV com a hora errada fecharia a votação antes do tempo.
        db.ref('.info/serverTimeOffset').on('value', function (snap) {
            serverOffset = Number(snap.val()) || 0;
        });

        var onErr = function (err) {
            console.error(err);
            setStatus(false, 'Sem permissão');
            showToast('O Firebase bloqueou a leitura. Confira as regras do banco.', 'error');
        };

        gameRef.child('queue').on('value', function (snap) {
            renderQueue(snap.val() || {});
        }, onErr);
        gameRef.child('scores').on('value', function (snap) {
            renderScores(snap.val());
        }, onErr);
        gameRef.child('voting').on('value', function (snap) {
            handleVoting(snap.val());
        }, onErr);
        gameRef.child('lastResult').on('value', function (snap) {
            handleResult(snap.val());
        });
        gameRef.child('participants').on('value', function (snap) {
            var val = snap.val();
            var n = val ? Object.keys(val).length : 0;
            participantsN = n;
            participantsMap = val || {};
            Votacao.people(participantsMap);
            if (overlayOpen && !endingVote && lastVoting) Votacao.render(lastVoting);
            document.getElementById('participantsCount').textContent = '👥 ' + n;
            updateApplauseMeter();
        }, onErr);
        gameRef.child('reactions').on('child_added', function (snap) {
            var data = snap.val();
            if (data && data.timestamp && Date.now() - data.timestamp > 15000) {
                snap.ref.remove();
                return;
            }
            showReaction(data);
            snap.ref.remove();
        });
        gameRef.child('applauseBy').on('value', function (snap) {
            applauseBy = snap.val() || {};
            applauseTotal = cappedApplause(applauseBy, currentSinger && U.playerKey(currentSinger));
            updateApplauseMeter();
        });
        gameRef.child('photos').on('child_added', function (snap) {
            var val = snap.val();
            if (!val || !U.safeDataImage(val.image)) return;
            if (val.timestamp && Date.now() - val.timestamp > 3 * 60 * 60 * 1000) return;
            photos.push(val);
            if (photos.length > 12) photos.splice(0, photos.length - 12);
        });
    }

    function setStatus(online, text) {
        document.getElementById('statusDot').classList.toggle('online', !!online);
        document.getElementById('statusText').textContent = text;
    }

    function generateQR() {
        var url = U.playerPageUrl();
        var link = document.getElementById('qrUrl');
        link.href = url;
        link.title = url;
        link.textContent = url.replace(/^https?:\/\//, '').replace(/^([^/]+)\/.*?([^/]+\/[^/?]+(\?.*)?)$/, function (m, host, tail) {
            return host.split('.')[0] + '…/' + tail;
        });
        var imgs = ['qrcode', 'qrBig', 'qrMini'].map(function (id) { return document.getElementById(id); });
        if (typeof QRCode === 'undefined' || !QRCode.toDataURL) {
            imgs[0].alt = 'QR Code indisponível. Use o link.';
            showToast('Não foi possível gerar o QR Code. Use o link.', 'error');
            return;
        }
        QRCode.toDataURL(url, {
            width: 600,
            margin: 1,
            errorCorrectionLevel: 'M',
            color: { dark: '#160733', light: '#ffffff' }
        }, function (err, dataUrl) {
            if (err || !dataUrl) {
                imgs[0].alt = 'QR Code indisponível. Use o link.';
                showToast('Não foi possível gerar o QR Code. Use o link.', 'error');
                return;
            }
            imgs.forEach(function (img) { if (img) img.src = dataUrl; });
        });
    }

    function copyLink() {
        var url = document.getElementById('qrUrl').href;
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url).then(function () {
                showToast('Link copiado', 'success');
            }).catch(function () {
                showToast('Selecione o link e copie', 'error');
            });
            return;
        }
        showToast('Selecione o link e copie', 'error');
    }

    function showReaction(r) {
        if (!r || typeof r !== 'object') return;
        var overlay = document.getElementById('reactionsOverlay');
        if (overlay.childElementCount > 24) overlay.firstElementChild.remove();

        if (r.type === 'clap') {
            var clap = document.createElement('div');
            clap.className = 'clap-burst';
            clap.textContent = '👏';
            clap.style.left = (Math.random() * 80 + 10) + '%';
            clap.style.top = (Math.random() * 60 + 20) + '%';
            overlay.appendChild(clap);
            setTimeout(function () { clap.remove(); }, 800);
            return;
        }

        var div = document.createElement('div');
        div.className = 'floating-reaction';
        div.style.left = (Math.random() * 70 + 8) + '%';

        if (r.type === 'emoji') {
            var emoji = document.createElement('span');
            emoji.className = 'emoji';
            emoji.textContent = String(r.value || '').slice(0, 8);
            div.appendChild(emoji);
        } else if (r.type === 'phrase') {
            var phrase = document.createElement('span');
            phrase.className = 'phrase';
            phrase.textContent = String(r.value || '').slice(0, 40);
            div.appendChild(phrase);
        } else {
            return;
        }

        if (r.name) {
            var sender = document.createElement('span');
            sender.className = 'sender';
            var photo = U.safeDataImage(r.photo);
            if (photo) {
                var img = document.createElement('img');
                img.src = photo;
                img.alt = '';
                sender.appendChild(img);
            }
            sender.appendChild(document.createTextNode(String(r.name).slice(0, 20)));
            div.appendChild(sender);
        }

        overlay.appendChild(div);
        setTimeout(function () { div.remove(); }, 4000);
    }

    function updateApplauseMeter() {
        var meter = document.getElementById('applauseMeter');
        if (!currentSinger) {
            meter.hidden = true;
            return;
        }
        meter.hidden = false;
        var countEl = document.getElementById('applauseCount');
        if (countEl.textContent !== String(applauseTotal) && applauseTotal > 0) {
            meter.classList.remove('bump');
            void meter.offsetWidth;
            meter.classList.add('bump');
        }
        countEl.textContent = String(applauseTotal);
        document.getElementById('applauseFill').style.width = Math.round(100 * Math.min(1, applauseTotal / applauseTarget())) + '%';
    }

    // ---------- Duelo pedido no Karaokê normal (convite aceito no celular) ----------
    var DUEL_TURN_SECONDS = 20;
    var qd = { itemId: null, turn: 'a', elapsed: 0, last: 0, timer: null };

    function isDuelItem(item) {
        return !!(item && item.partner && item.partner.id && item.partnerStatus === 'accepted');
    }

    function duelLabel(item) {
        return (item.name || 'Sem nome') + ' ⚔️ ' + (item.partner.name || 'Alguém');
    }

    function syncQueueDuel() {
        var want = isDuelItem(currentSinger) && hasPlayed && !quizOn();
        if (!want) { stopQueueDuel(); return; }
        if (qd.itemId === currentSinger.id && qd.timer) return;
        qd.itemId = currentSinger.id;
        qd.turn = 'a';
        qd.elapsed = 0;
        qd.last = Date.now();
        gameRef.child('queue/' + qd.itemId + '/turn').set('a');
        renderQueueDuelBanner();
        document.getElementById('duelBanner').hidden = false;
        clearInterval(qd.timer);
        qd.timer = setInterval(function () {
            var now = Date.now();
            if (isPlaying) qd.elapsed += (now - qd.last) / 1000;
            qd.last = now;
            var left = Math.max(0, DUEL_TURN_SECONDS - qd.elapsed);
            document.getElementById('duelTurnFill').style.width = (100 * left / DUEL_TURN_SECONDS) + '%';
            if (left <= 0) swapQueueDuel();
        }, 200);
    }

    function swapQueueDuel() {
        if (!qd.timer || !currentSinger) return;
        qd.turn = qd.turn === 'a' ? 'b' : 'a';
        qd.elapsed = 0;
        gameRef.child('queue/' + qd.itemId + '/turn').set(qd.turn);
        renderQueueDuelBanner();
    }

    function renderQueueDuelBanner() {
        var item = currentSinger;
        if (!item || !isDuelItem(item)) return;
        var sides = { a: { name: item.name, photo: item.photo }, b: item.partner };
        ['a', 'b'].forEach(function (k) {
            var side = document.getElementById('duelSide' + k.toUpperCase());
            fillAvatar(side.querySelector('.d-av'), sides[k].photo);
            side.querySelector('.d-name').textContent = sides[k].name || '';
            side.classList.toggle('turn', qd.turn === k);
        });
        document.getElementById('duelTurnText').textContent = 'Vez de ' + (sides[qd.turn].name || '');
    }

    function stopQueueDuel() {
        if (!qd.timer && !qd.itemId) return;
        clearInterval(qd.timer);
        qd.timer = null;
        qd.itemId = null;
        if (!quizOn()) document.getElementById('duelBanner').hidden = true;
    }

    function renderQueue(queue) {
        var items = Object.keys(queue).map(function (id) {
            return Object.assign({ id: id }, queue[id]);
        }).sort(function (a, b) {
            return (a.timestamp || 0) - (b.timestamp || 0);
        });

        document.getElementById('queueCount').textContent = String(items.length);
        var list = document.getElementById('queueList');
        list.replaceChildren();

        if (!items.length) {
            list.appendChild(emptyState('🎵', 'Fila vazia'));
            clearStage();
            return;
        }

        var shown = items.slice(0, 6);
        shown.forEach(function (item, index) {
            list.appendChild(queueRow(item, index));
        });
        if (items.length > shown.length) {
            var more = document.createElement('div');
            more.className = 'more-line';
            more.textContent = '+ ' + (items.length - shown.length) + ' na fila';
            list.appendChild(more);
        }

        var first = items[0];
        var singerChanged = currentSinger && currentSinger.id !== first.id;
        if (singerChanged) {
            gameRef.child('applause').set(0);
            gameRef.child('applauseBy').remove();
            applauseBy = {};
            gameRef.child('photos').remove();
            photos = [];
            applauseTotal = 0;
            hasPlayed = false;
            updateApplauseMeter();
        }

        currentSinger = first;
        renderSinger(first);
        updateApplauseMeter();
        if (singerChanged) stopQueueDuel();
        syncQueueDuel();

        if (first.videoId && first.videoId !== loadedVideoId) whenStageFree(function () {
            if (currentSinger && currentSinger.id === first.id) loadVideo(first.videoId);
        });
        else if (!first.videoId) clearVideo();
    }

    function queueRow(item, index) {
        var row = document.createElement('div');
        row.className = 'queue-item' + (index === 0 ? ' now' : '');

        var pos = document.createElement('div');
        pos.className = 'position';
        pos.textContent = index === 0 ? '🎤' : String(index);
        if (index === 0) pos.title = 'No palco';

        var avatar = document.createElement('div');
        avatar.className = 'avatar';
        var photo = U.safeDataImage(item.photo);
        if (photo) {
            var img = document.createElement('img');
            img.src = photo;
            img.alt = '';
            avatar.appendChild(img);
        } else {
            avatar.textContent = '🎤';
        }

        var info = document.createElement('div');
        info.className = 'info';
        var name = document.createElement('div');
        name.className = 'name';
        name.textContent = item.name || 'Sem nome';
        var song = document.createElement('div');
        song.className = 'song';
        song.textContent = U.decodeHtml(item.song || 'Escolhendo...');
        info.append(name, song);

        var remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'remove-btn';
        remove.textContent = '✕';
        remove.setAttribute('aria-label', 'Remover ' + (item.name || 'da fila'));
        remove.addEventListener('click', function () {
            if (confirm('Remover ' + (item.name || 'esta pessoa') + ' da fila?')) {
                gameRef.child('queue/' + item.id).remove();
            }
        });

        row.append(pos, avatar, info, remove);
        return row;
    }

    function avatarNode(className, photo, fallback) {
        var node = document.createElement('div');
        node.className = className;
        fillAvatar(node, photo, fallback);
        return node;
    }

    function fillAvatar(node, photo, fallback) {
        node.replaceChildren();
        var src = U.safeDataImage(photo);
        if (src) {
            var img = document.createElement('img');
            img.src = src;
            img.alt = '';
            node.appendChild(img);
        } else {
            node.textContent = fallback || '🎤';
        }
    }

    function renderSinger(item) {
        var card = document.getElementById('singerCard');
        card.className = 'singer-card';
        card.replaceChildren();

        var info = document.createElement('div');
        info.className = 'singer-info';
        var label = document.createElement('div');
        label.className = 'label';
        label.textContent = isDuelItem(item) ? '⚔️ Duelo no palco' : 'Ao vivo no palco';
        var name = document.createElement('div');
        name.className = 'name';
        name.textContent = isDuelItem(item) ? duelLabel(item) : (item.name || 'Sem nome');
        var song = document.createElement('div');
        song.className = 'song';
        song.textContent = U.decodeHtml(item.song || 'Escolhendo a música...');
        info.append(label, name, song);
        card.append(avatarNode('singer-avatar', item.photo), info);
        document.getElementById('placeholder').classList.add('hidden');

        if (item.id !== lastIntroId) {
            lastIntroId = item.id;
            showIntro(item);
        }
    }

    // Cartão "Agora no palco" quando muda o cantor. O vídeo só começa depois dele.
    function showIntro(item) {
        if (resultShowing || quizOn()) {
            whenStageFree(function () {
                if (currentSinger && currentSinger.id === item.id) showIntro(item);
            }, true);
            return;
        }
        var card = document.getElementById('introCard');
        fillAvatar(document.getElementById('introAvatar'), item.photo);
        document.getElementById('introName').textContent = isDuelItem(item) ? duelLabel(item) : (item.name || 'Sem nome');
        document.getElementById('introEyebrow').textContent = isDuelItem(item) ? 'Duelo no palco' : 'Agora no palco';
        document.getElementById('introSong').textContent = U.decodeHtml(item.song || '');
        card.classList.remove('out');
        card.hidden = false;
        introShowing = true;
        clearTimeout(introTimer);
        introTimer = setTimeout(function () {
            card.classList.add('out');
            introTimer = setTimeout(function () {
                card.hidden = true;
                card.classList.remove('out');
                introShowing = false;
                runPending();
            }, 600);
        }, 3600);
    }

    function hideIntro() {
        clearTimeout(introTimer);
        var card = document.getElementById('introCard');
        card.hidden = true;
        card.classList.remove('out');
        introShowing = false;
    }

    var pendingIntro = null;
    function quizOn() { return !!(window.KaraokeModes && window.KaraokeModes.busy()); }

    function whenStageFree(fn, isIntro) {
        if (!introShowing && !resultShowing && !quizOn()) { fn(); return; }
        if (isIntro) pendingIntro = fn; else pendingLoad = fn;
    }

    function runPending() {
        if (introShowing || resultShowing || quizOn()) return;
        if (pendingIntro) {
            var i = pendingIntro;
            pendingIntro = null;
            i();
            if (introShowing) return;
        }
        if (pendingLoad) {
            var f = pendingLoad;
            pendingLoad = null;
            f();
        }
    }

    function clearStage() {
        stopQueueDuel();
        currentSinger = null;
        loadedVideoId = null;
        wantedVideoId = null;
        hasPlayed = false;
        var card = document.getElementById('singerCard');
        card.className = 'singer-card empty';
        card.replaceChildren();
        var line = document.createElement('span');
        line.className = 'empty-line';
        line.textContent = '🎤 Ninguém cantando ainda. Peça sua música pelo celular!';
        card.appendChild(line);
        lastIntroId = null;
        pendingLoad = null;
        pendingIntro = null;
        hideIntro();
        document.getElementById('placeholder').classList.remove('hidden');
        document.getElementById('applauseMeter').hidden = true;
        hidePlayOverlay();
        hideVideoError();
        destroyVideo();
    }

    function emptyState(icon, text) {
        var wrap = document.createElement('div');
        wrap.className = 'empty-state';
        var i = document.createElement('div');
        i.className = 'icon';
        i.textContent = icon;
        var p = document.createElement('p');
        p.textContent = text;
        wrap.append(i, p);
        return wrap;
    }

    function ensureYT() {
        if (window.YT && window.YT.Player) return Promise.resolve(true);
        if (ytApiPromise) return ytApiPromise;
        ytApiPromise = new Promise(function (resolve) {
            var done = false;
            var finish = function (ok) {
                if (done) return;
                done = true;
                resolve(ok);
            };
            var timeout = setTimeout(function () { finish(!!(window.YT && window.YT.Player)); }, 8000);
            var previous = window.onYouTubeIframeAPIReady;
            window.onYouTubeIframeAPIReady = function () {
                clearTimeout(timeout);
                if (typeof previous === 'function') previous();
                finish(true);
            };
            var tag = document.createElement('script');
            tag.src = 'https://www.youtube.com/iframe_api';
            tag.async = true;
            tag.onerror = function () {
                clearTimeout(timeout);
                finish(false);
            };
            document.head.appendChild(tag);
        });
        return ytApiPromise;
    }

    function mountPlayerDiv() {
        var node = document.getElementById('ytPlayer');
        if (!node) {
            node = document.createElement('div');
            node.id = 'ytPlayer';
            var wrapper = document.getElementById('videoWrapper');
            wrapper.insertBefore(node, wrapper.firstChild);
        }
        return node;
    }

    function playerSize() {
        var box = document.getElementById('videoWrapper').getBoundingClientRect();
        return {
            width: Math.max(280, Math.round(box.width)),
            height: Math.max(158, Math.round(box.height))
        };
    }

    function resizePlayer() {
        if (!ytPlayer || !ytPlayer.setSize) return;
        var size = playerSize();
        try { ytPlayer.setSize(size.width, size.height); } catch (e) {}
    }

    function loadVideo(id) {
        if (!/^[\w-]{11}$/.test(id)) return;
        if (loadedVideoId === id && (ytPlayer || document.querySelector('#videoWrapper iframe'))) return;
        wantedVideoId = id;
        hasPlayed = false;
        hideVideoError();
        document.getElementById('placeholder').classList.add('hidden');
        showPlayOverlay('Toque para tocar com som');

        ensureYT().then(function (ok) {
            if (wantedVideoId !== id) return;
            if (!ok) {
                mountFallback(id);
                return;
            }
            var size = playerSize();
            if (ytPlayer && ytPlayer.loadVideoById) {
                loadedVideoId = id;
                ytPlayer.loadVideoById(id);
                return;
            }
            destroyVideo();
            wantedVideoId = id;
            mountPlayerDiv();
            var token = ++playerToken;
            try {
            ytPlayer = new YT.Player('ytPlayer', {
                width: size.width,
                height: size.height,
                videoId: id,
                playerVars: {
                    autoplay: 1,
                    rel: 0,
                    modestbranding: 1,
                    playsinline: 1,
                    origin: location.origin
                },
                events: {
                    onReady: function (event) {
                        if (token !== playerToken) return;
                        loadedVideoId = id;
                        try { event.target.playVideo(); } catch (e) {}
                        resizePlayer();
                    },
                    onStateChange: function (event) {
                        if (token !== playerToken) return;
                        onPlayerState(event);
                    },
                    onError: function (event) {
                        if (token !== playerToken) return;
                        showVideoError(event.data);
                    }
                }
            });
            loadedVideoId = id;
            } catch (err) {
                console.error(err);
                mountFallback(id);
            }
        });
    }

    function mountFallback(id) {
        destroyVideo();
        wantedVideoId = id;
        loadedVideoId = id;
        var frame = document.createElement('iframe');
        frame.src = 'https://www.youtube.com/embed/' + id + '?autoplay=1&rel=0&modestbranding=1&playsinline=1';
        frame.title = 'Vídeo de karaokê';
        frame.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen';
        frame.allowFullscreen = true;
        document.getElementById('videoWrapper').insertBefore(frame, document.getElementById('videoWrapper').firstChild);
        showPlayOverlay('Se o vídeo não começar, use o play do YouTube');
    }

    function destroyVideo() {
        playerToken += 1;
        if (ytPlayer && ytPlayer.destroy) {
            try { ytPlayer.destroy(); } catch (e) {}
        }
        ytPlayer = null;
        var frame = document.querySelector('#videoWrapper iframe');
        if (frame) frame.remove();
        var leftover = document.getElementById('ytPlayer');
        if (leftover) leftover.remove();
    }

    function clearVideo() {
        loadedVideoId = null;
        wantedVideoId = null;
        destroyVideo();
        hidePlayOverlay();
        setPlaying(false);
        setVoteAttention(false);
    }

    function onPlayerState(event) {
        if (!window.YT || !YT.PlayerState) return;
        if (event.data === YT.PlayerState.PLAYING) {
            hasPlayed = true;
            setPlaying(true);
            syncQueueDuel();
            setVoteAttention(false);
            hidePlayOverlay();
            hideVideoError();
        } else if (event.data === YT.PlayerState.PAUSED) {
            setPlaying(false);
        } else if (event.data === YT.PlayerState.ENDED) {
            setPlaying(false);
            if (currentSinger) setVoteAttention(true);
            hidePlayOverlay();
            if (quizOn()) { window.KaraokeModes.videoEnded(); return; }
            stopQueueDuel();
            if (currentSinger && !votingActive && !endingVote) startVoting();
        }
    }

    function playVideo() {
        hideVideoError();
        if (ytPlayer && ytPlayer.playVideo) {
            try { ytPlayer.playVideo(); } catch (e) {}
            return;
        }
        if (currentSinger && currentSinger.videoId) loadVideo(currentSinger.videoId);
    }

    function pauseVideo() {
        if (ytPlayer && ytPlayer.pauseVideo) {
            try { ytPlayer.pauseVideo(); } catch (e) {}
        }
    }

    function showPlayOverlay(message) {
        if (hasPlayed) return;
        var overlay = document.getElementById('playOverlay');
        overlay.hidden = false;
        document.getElementById('playOverlayText').textContent = message || 'Toque para tocar com som';
    }

    function hidePlayOverlay() {
        document.getElementById('playOverlay').hidden = true;
    }

    function showVideoError(code) {
        hidePlayOverlay();
        var messages = {
            2: 'O código desse vídeo é inválido.',
            5: 'O player do YouTube teve um erro. Tente tocar de novo.',
            100: 'Esse vídeo não está disponível.',
            101: 'O dono do vídeo não deixa tocar fora do YouTube. Peça outra versão.',
            150: 'O dono do vídeo não deixa tocar fora do YouTube. Peça outra versão.'
        };
        document.getElementById('videoErrorText').textContent = messages[code] || 'Não foi possível reproduzir este vídeo.';
        document.getElementById('videoError').hidden = false;
    }

    function hideVideoError() {
        document.getElementById('videoError').hidden = true;
    }

    function renderScores(scores) {
        lastScores = scores;
        if (quizOn()) return;
        var list = document.getElementById('scoreboard');
        var rows = U.scoreRows(scores);
        list.replaceChildren();
        if (!rows.length) {
            list.appendChild(emptyState('⭐', 'Sem pontuações'));
            return;
        }
        var podium = document.createElement('div');
        podium.className = 'podium';
        var medals = ['🥇', '🥈', '🥉'];
        for (var p = 0; p < 3; p++) {
            var row = rows[p];
            var step = document.createElement('div');
            step.className = 'step p' + (p + 1) + (row ? '' : ' vacant');
            var medal = document.createElement('div');
            medal.className = 'medal';
            medal.textContent = medals[p];
            var who = document.createElement('div');
            who.className = 'who';
            who.textContent = row ? row.name : '–';
            var block = document.createElement('div');
            block.className = 'block';
            block.textContent = row ? String(row.points) : '';
            step.append(medal, who, block);
            if (row && row.songs > 1) {
                var sub = document.createElement('div');
                sub.className = 'sub';
                sub.textContent = row.songs + ' músicas';
                step.appendChild(sub);
            }
            podium.appendChild(step);
        }
        list.appendChild(podium);
        rows.slice(3, 10).forEach(function (row, i) {
            var item = document.createElement('div');
            item.className = 'score-item';
            var rank = document.createElement('div');
            rank.className = 'rank';
            rank.textContent = String(i + 4);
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

    function startVoting() {
        if (!currentSinger) {
            showToast('Ninguém na fila', 'error');
            return;
        }
        if (votingActive || endingVote) return;
        setVoteAttention(false);
        votingActive = true;
        var singer = currentSinger;
        var round = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
        // Transação: se outra TV já abriu a votação, não sobrescreve os votos dela.
        gameRef.child('voting').transaction(function (current) {
            if (current && current.active) return;
            return {
                round: round,
                singerId: singer.id,
                playerId: U.playerKey(singer) || null,
                singerName: singer.name || 'Cantor',
                singerPhoto: U.safeDataImage(singer.photo) || null,
                singerSong: U.decodeHtml(singer.song || ''),
                applause: cappedApplause(applauseBy, U.playerKey(singer)),
                audience: audienceSize(),
                duel: isDuelItem(singer) || null,
                partnerId: isDuelItem(singer) ? singer.partner.id : null,
                partnerName: isDuelItem(singer) ? (singer.partner.name || 'Alguém') : null,
                partnerPhoto: isDuelItem(singer) ? (U.safeDataImage(singer.partner.photo) || null) : null,
                active: true,
                seconds: CFG.voteSeconds,
                startTime: firebase.database.ServerValue.TIMESTAMP
            };
        }).catch(function (err) {
            votingActive = false;
            console.error(err);
            showToast('Não foi possível abrir a votação', 'error');
        });
    }

    function handleVoting(voting) {
        if (!voting || !voting.active) {
            votingActive = false;
            if (overlayOpen && !endingVote) closeVotingOverlay();
            return;
        }
        votingActive = true;
        lastVoting = voting;
        document.getElementById('statApplause').textContent = String(voting.applause || 0);
        if (!overlayOpen && voting.startTime) openVotingOverlay(voting);
        else if (overlayOpen && !endingVote) Votacao.render(voting);
    }

    function duelTally(voting) {
        var t = { a: 0, b: 0 };
        Object.keys(voting.votes || {}).forEach(function (k) {
            if (k === voting.playerId || k === voting.partnerId) return;
            if (voting.votes[k] === 'a' || voting.votes[k] === 'b') t[voting.votes[k]] += 1;
        });
        return t;
    }

    function openVotingOverlay(voting) {
        overlayOpen = true;
        endingVote = false;
        document.getElementById('votingOverlay').classList.add('show');
        document.getElementById('votingSinger').textContent = voting.duel
            ? 'A · ' + (voting.singerName || '') + ' ⚔️ B · ' + (voting.partnerName || '')
            : (voting.singerName || '');
        document.getElementById('votingSong').textContent = U.decodeHtml(voting.singerSong || '');
        startSlideshow();

        // TV antiga abriu a votação: ela fecha em 20.
        var total = Number(voting.seconds) || 20;
        var timerEl = document.getElementById('votingTimer');
        var alertEl = document.getElementById('votingAlert');
        var elapsedNow = function () {
            var start = Number((lastVoting || voting).startTime) || voting.startTime;
            return Math.max(0, (Date.now() + serverOffset - start) / 1000);
        };
        allVotedAt = 0;
        Votacao.render(voting);
        Votacao.open(elapsedNow() < 3);
        var tick = function () {
            var elapsed = elapsedNow();
            var exact = Math.max(0, total - elapsed);
            var remaining = Math.ceil(exact);
            timerEl.textContent = String(remaining);
            timerEl.classList.toggle('urgent', remaining <= 5);
            var ring = document.getElementById('votingRing');
            ring.style.strokeDashoffset = String(326.73 * (1 - exact / total));
            ring.classList.toggle('urgent', remaining <= 5);
            var st = Votacao.status(lastVoting || voting);
            var text = Votacao.alertText(st, remaining, voting.duel);
            if (alertEl.textContent !== text) alertEl.textContent = text;
            // Todos votaram: fecha antes. Se há celular apagado há pouco, espera o tempo todo.
            var done = st.voted > 0 && !st.missing.length && !st.away;
            if (!done) allVotedAt = 0;
            else if (!allVotedAt) allVotedAt = Date.now();
            var early = done && elapsed >= EARLY_MIN && Date.now() - allVotedAt >= EARLY_GRACE * 1000;
            // Quase um segundo a mais que o celular, para o voto do último instante chegar.
            if (elapsed >= total + 0.8 || early) finishVoting();
        };
        voteTick = tick;
        tick();
        clearInterval(votingTimer);
        votingTimer = setInterval(tick, 250);
    }

    function startSlideshow() {
        var display = document.getElementById('clipDisplay');
        var tag = document.getElementById('clipSenderTag');
        var index = 0;
        var show = function () {
            if (!photos.length) {
                display.replaceChildren(emptyState('📸', 'Nenhuma foto ainda'));
                tag.hidden = true;
                return;
            }
            var photo = photos[index % photos.length];
            index += 1;
            var img = document.createElement('img');
            img.src = U.safeDataImage(photo.image);
            img.alt = 'Foto enviada pela plateia';
            display.replaceChildren(img);
            if (photo.senderName) {
                tag.hidden = false;
                document.getElementById('clipSenderName').textContent = String(photo.senderName).slice(0, 20);
                var avatar = document.getElementById('clipSenderPhoto');
                var src = U.safeDataImage(photo.senderPhoto);
                if (src) {
                    avatar.src = src;
                    avatar.hidden = false;
                } else {
                    avatar.hidden = true;
                }
            } else {
                tag.hidden = true;
            }
        };
        show();
        clearInterval(slideTimer);
        slideTimer = setInterval(show, 2500);
    }

    function finishVoting() {
        if (endingVote) return;
        endingVote = true;
        clearInterval(votingTimer);
        clearInterval(slideTimer);

        // Transação: só UMA TV fecha a votação e soma os pontos, mesmo com várias abertas.
        var closed = null;
        gameRef.child('voting').transaction(function (current) {
            if (!current || !current.active) return;
            closed = current;
            return { active: false, round: current.round || null, closedAt: firebase.database.ServerValue.TIMESTAMP };
        }).then(function (res) {
            if (!res.committed || !closed) return null;
            var voting = closed;
            if (voting.duel) return finishQueueDuel(voting);
            var values = Object.keys(voting.votes || {}).map(function (key) {
                return Number(voting.votes[key]);
            }).filter(function (n) { return !isNaN(n); });
            var voteCount = values.length;
            var voteAvg = voteCount ? values.reduce(function (a, b) { return a + b; }, 0) / voteCount : 0;
            var sc = KaraokeScore.performance(voteAvg, voteCount, Number(voting.applause) || 0, Number(voting.audience) || 1);
            var applauseScore = sc.applause;
            var voteScore = sc.stars;
            var totalScore = sc.total;
            var name = voting.singerName || 'Cantor';
            var updates = {};
            updates.lastResult = {
                playerId: voting.playerId || null,
                singerName: name,
                singerPhoto: U.safeDataImage(voting.singerPhoto) || null,
                singerSong: voting.singerSong || '',
                applause: Number(voting.applause) || 0,
                applauseScore: applauseScore,
                voteScore: voteScore,
                voteAvg: voteAvg.toFixed(1),
                voteCount: voteCount,
                totalScore: totalScore,
                finishedAt: Date.now()
            };
            updates.applause = 0;
            updates.applauseBy = null;
            updates.photos = null;
            if (voting.singerId) updates['queue/' + voting.singerId] = null;

            var writes = [gameRef.update(updates)];
            writes.push(gameRef.child('scores/' + U.scoreKey(name)).transaction(function (current) {
                return KaraokeScore.bestOf(current, name, totalScore);
            }));
            return Promise.all(writes);
        }).catch(function (err) {
            console.error(err);
            showToast('Erro ao encerrar a votação', 'error');
        }).finally(function () {
            photos = [];
            loadedVideoId = null;
            setTimeout(closeVotingOverlay, 1600);
        });
    }

    function finishQueueDuel(voting) {
        var t = duelTally(voting);
        var winner = t.a === t.b ? 'tie' : (t.a > t.b ? 'a' : 'b');
        var sides = {
            a: { name: voting.singerName || 'Cantor', photo: U.safeDataImage(voting.singerPhoto) || null },
            b: { name: voting.partnerName || 'Alguém', photo: U.safeDataImage(voting.partnerPhoto) || null }
        };
        var pts = winner === 'tie' ? { a: 70, b: 70 } : (winner === 'a' ? { a: 100, b: 40 } : { a: 40, b: 100 });
        var updates = {};
        updates.lastResult = {
            duel: true,
            winner: winner,
            a: sides.a,
            b: sides.b,
            votesA: t.a,
            votesB: t.b,
            pointsA: pts.a,
            pointsB: pts.b,
            singerName: winner === 'tie' ? 'Empate!' : sides[winner].name,
            singerPhoto: winner === 'tie' ? null : sides[winner].photo,
            singerSong: voting.singerSong || '',
            applause: Number(voting.applause) || 0,
            voteCount: t.a + t.b,
            totalScore: winner === 'tie' ? 70 : 100,
            finishedAt: Date.now()
        };
        updates.applause = 0;
        updates.applauseBy = null;
        updates.photos = null;
        if (voting.singerId) updates['queue/' + voting.singerId] = null;
        var writes = [gameRef.update(updates)];
        ['a', 'b'].forEach(function (k) {
            var name = sides[k].name;
            writes.push(gameRef.child('scores/' + U.scoreKey(name)).transaction(function (current) {
                return KaraokeScore.bestOf(current, name, pts[k]);
            }));
        });
        return Promise.all(writes);
    }

    function closeVotingOverlay() {
        overlayOpen = false;
        endingVote = false;
        votingActive = false;
        clearInterval(votingTimer);
        clearInterval(slideTimer);
        lastVoting = null;
        Votacao.close();
        document.getElementById('votingOverlay').classList.remove('show');
    }

    // Aplausos: cada pessoa conta no máximo 30 toques; quem canta não conta.
    function cappedApplause(by, singerKey) {
        var sum = 0;
        Object.keys(by || {}).forEach(function (k) {
            if (singerKey && k === singerKey) return;
            sum += Math.max(0, Math.min(KaraokeScore.TAP_CAP, Number(by[k]) || 0));
        });
        return sum;
    }

    function audienceSize() {
        return Math.max(1, participantsN - 1);
    }

    function applauseTarget() {
        return audienceSize() * KaraokeScore.TAP_FULL;
    }

    // Resultado na TV: aparece em todas as TVs abertas quando a votação fecha.
    function handleResult(result) {
        if (!result || !result.finishedAt) return;
        var key = String(result.finishedAt) + '|' + (result.singerName || '');
        if (lastResultSeen === null) {
            lastResultSeen = key;
            if (Date.now() - result.finishedAt > 15000) return;
        } else if (key === lastResultSeen) {
            return;
        }
        lastResultSeen = key;
        showResult(result);
    }

    function showResult(result) {
        var overlay = document.getElementById('resultOverlay');
        fillAvatar(document.getElementById('resultAvatar'), result.singerPhoto);
        document.getElementById('resultName').textContent = result.singerName || 'Cantor';
        document.getElementById('resultSong').textContent = U.decodeHtml(result.singerSong || '');
        var avg = Number(result.voteAvg) || 0;
        var stars = document.getElementById('resultStars');
        stars.replaceChildren();
        for (var i = 1; i <= 5; i++) {
            var st = document.createElement('span');
            st.textContent = '⭐';
            if (i > Math.round(avg)) st.className = 'off';
            stars.appendChild(st);
        }
        document.getElementById('resultEyebrow').textContent = result.duel ? '⚔️ Resultado do duelo' : 'Que performance!';
        if (result.duel) {
            stars.replaceChildren();
            document.getElementById('resultName').textContent = result.winner === 'tie' ? 'Empate!' : (result.singerName || '') + ' venceu!';
            if (result.winner === 'tie') fillAvatar(document.getElementById('resultAvatar'), null, '🤝');
        }
        var votes = Number(result.voteCount) || 0;
        var detail = result.duel
            ? '⚔️ ' + ((result.a && result.a.name) || '') + ' ' + (Number(result.votesA) || 0) + ' x ' + (Number(result.votesB) || 0) + ' ' + ((result.b && result.b.name) || '') +
              (result.winner === 'tie' ? '  ·  os dois levam 70 pts' : '  ·  vencedor 100 pts, quem perdeu 40')
            : votes
            ? '⭐ ' + votes + (votes === 1 ? ' voto' : ' votos') + ', média ' + avg.toFixed(1).replace('.', ',')
            : '⭐ sem votos';
        if (!result.duel) {
            if (typeof result.voteScore === 'number') detail += ' = ' + result.voteScore + ' pts';
            detail += '  ·  👏 ' + (Number(result.applause) || 0) + ' aplausos';
            if (typeof result.applauseScore === 'number') detail += ' = ' + result.applauseScore + ' pts';
        }
        document.getElementById('resultDetail').textContent = detail;
        overlay.classList.remove('out');
        overlay.hidden = false;
        resultShowing = true;
        countUp(document.getElementById('resultScore'), Number(result.totalScore) || 0, 1600);
        confetti(document.getElementById('confetti'), 4200);
        clearTimeout(resultTimer);
        resultTimer = setTimeout(function () {
            overlay.classList.add('out');
            resultTimer = setTimeout(function () {
                overlay.hidden = true;
                overlay.classList.remove('out');
                resultShowing = false;
                runPending();
            }, 600);
        }, 5600);
    }

    function countUp(el, target, ms) {
        var start = performance.now();
        var step = function (now) {
            var t = Math.max(0, Math.min(1, (now - start) / ms));
            var eased = 1 - Math.pow(1 - t, 3);
            el.textContent = String(Math.round(target * eased));
            if (t < 1) requestAnimationFrame(step);
        };
        el.textContent = '0';
        requestAnimationFrame(step);
    }

    function confetti(canvas, ms) {
        if (!canvas || !canvas.getContext) return;
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        var ctx = canvas.getContext('2d');
        if (!ctx) return;
        var dpr = Math.min(2, window.devicePixelRatio || 1);
        var W = canvas.clientWidth || window.innerWidth;
        var H = canvas.clientHeight || window.innerHeight;
        canvas.width = W * dpr;
        canvas.height = H * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        var colors = ['#ffc83d', '#ff2e88', '#7c3aed', '#22e4ff', '#2df5b0', '#ffffff'];
        var unit = Math.max(6, H / 120);
        var parts = [];
        for (var i = 0; i < 180; i++) {
            var fromLeft = i % 2 === 0;
            parts.push({
                x: fromLeft ? -10 : W + 10,
                y: H * (0.55 + Math.random() * 0.35),
                vx: (fromLeft ? 1 : -1) * (W / 90) * (0.5 + Math.random()),
                vy: -(H / 60) * (0.6 + Math.random() * 0.8),
                r: Math.random() * Math.PI,
                vr: (Math.random() - 0.5) * 0.3,
                w: unit * (0.6 + Math.random() * 0.8),
                h: unit * (0.3 + Math.random() * 0.4),
                c: colors[i % colors.length]
            });
        }
        var start = performance.now();
        var frame = function (now) {
            var t = now - start;
            ctx.clearRect(0, 0, W, H);
            parts.forEach(function (p) {
                p.vy += H / 2600;
                p.vx *= 0.99;
                p.x += p.vx;
                p.y += p.vy;
                p.r += p.vr;
                ctx.save();
                ctx.translate(p.x, p.y);
                ctx.rotate(p.r);
                ctx.globalAlpha = Math.max(0, 1 - t / ms);
                ctx.fillStyle = p.c;
                ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
                ctx.restore();
            });
            if (t < ms) requestAnimationFrame(frame);
            else ctx.clearRect(0, 0, W, H);
        };
        requestAnimationFrame(frame);
    }

    function skipSinger() {
        if (!currentSinger) return;
        var name = currentSinger.name || 'esta pessoa';
        var btn = document.getElementById('btnSkip');
        if (!skipArmed) {
            btn.classList.add('armed');
            btn.querySelector('.lbl').textContent = 'Pular ' + name + '? Toque de novo';
            skipArmed = setTimeout(disarmSkip, 3500);
            return;
        }
        disarmSkip();
        setVoteAttention(false);
        var updates = {};
        updates['queue/' + currentSinger.id] = null;
        updates.applause = 0;
        updates.applauseBy = null;
        updates.photos = null;
        updates.voting = { active: false };
        photos = [];
        gameRef.update(updates).catch(function () {
            showToast('Não foi possível pular', 'error');
        });
    }

    function resetAll() {
        openReset();
    }

    function doReset() {
        clearInterval(votingTimer);
        clearInterval(slideTimer);
        gameRef.set(null).then(function () {
            location.reload();
        }).catch(function () {
            showToast('Não foi possível resetar', 'error');
        });
    }

    window.KaraokeTV = {
        ref: function () { return gameRef; },
        serverOffset: function () { return serverOffset; },
        pauseVideo: function () { pauseVideo(); },
        fillAvatar: fillAvatar,
        confetti: function (ms) { confetti(document.getElementById('confetti'), ms); },
        confettiOn: confetti,
        showToast: function (m, t) { showToast(m, t); },
        renderScores: function () { renderScores(lastScores); },
        emptyState: emptyState,
        fitFrame: function () { fitFrame(); },
        resume: function () {
            runPending();
            if (!quizOn() && currentSinger && currentSinger.videoId && loadedVideoId !== currentSinger.videoId) loadVideo(currentSinger.videoId);
            if (!currentSinger) document.getElementById('placeholder').classList.remove('hidden');
        },
        participants: function () { return participantsMap; },
        playVideoId: function (id) { hideIntro(); document.getElementById('placeholder').classList.add('hidden'); loadVideo(id); },
        playVideo: function () { playVideo(); },
        stopVideo: function () { clearVideo(); if (!currentSinger) document.getElementById('placeholder').classList.remove('hidden'); else { loadedVideoId = null; } },
        isPlaying: function () { return isPlaying; }
    };

    function showToast(message, type) {
        var toast = document.getElementById('toast');
        toast.textContent = message;
        toast.className = 'toast ' + (type || '') + ' show';
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () {
            toast.classList.remove('show');
        }, 3200);
    }
})();
