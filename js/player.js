(function () {
    'use strict';

    var U = window.KaraokeUtil;
    var CFG = window.KARAOKE;
    var gameRef;
    var listenersReady = false;
    var player = {
        id: null,
        name: '',
        photo: null,
        queueId: null,
        inQueue: false,
        isMyTurn: false,
        joining: false
    };
    var voting = freshVote();
    var serverOffset = 0;
    var myApplause = 0;
    var cameraStream = null;
    var modalStream = null;
    var currentSingerId = null;
    var voteTimer = null;
    var wasMyTurn = false;
    var toastTimer = null;
    var lastResultSeen = '';
    var TAP_CAP = (window.KaraokeScore && KaraokeScore.TAP_CAP) || 30;
    var capWarned = false;
    var quizMode = false;
    var quizNow = null;
    var relogio = null;        // hora comum da sala (js/relogio.js)
    var boardPhotos = {};
    var quizState = { id: null, answered: false, choice: -1, seenAt: 0, timer: null, last: null };
    var participants = {};
    var lastQueue = null;
    var currentMode = 'karaoke';
    var lastInviteStatus = {};
    var duelSearchSeq = 0;

    document.addEventListener('DOMContentLoaded', init);
    window.addEventListener('pagehide', stopCameras);

    function init() {
        var sala = U.roomId();
        if (sala) {
            var badge = document.getElementById('roomBadge');
            badge.hidden = false;
            badge.textContent = 'Sala ' + sala;
        }

        document.getElementById('photoBtn').addEventListener('click', handlePhoto);
        document.getElementById('joinBtn').addEventListener('click', joinGame);
        document.getElementById('nameInput').addEventListener('keydown', function (event) {
            if (event.key === 'Enter') joinGame();
        });
        document.getElementById('joinQueueBtn').addEventListener('click', showSearch);
        document.getElementById('leaveQueueBtn').addEventListener('click', leaveQueue);
        document.getElementById('resetUserBtn').addEventListener('click', resetUser);
        document.getElementById('backBtn').addEventListener('click', hideSearch);
        document.getElementById('cancelSearchBtn').addEventListener('click', hideSearch);
        document.getElementById('searchForm').addEventListener('submit', searchMusic);
        document.getElementById('linkForm').addEventListener('submit', usePastedLink);
        document.getElementById('applauseBtn').addEventListener('click', sendApplause);
        document.getElementById('qVideoBtn').addEventListener('click', function () { if (lastMatch) window.VideoCampeao.abrir(lastMatch); });
        document.getElementById('photoCaptureBtn').addEventListener('click', openPhotoModal);
        document.getElementById('closePhotoBtn').addEventListener('click', closePhotoModal);
        document.getElementById('discardPhotoBtn').addEventListener('click', closePhotoModal);
        document.getElementById('captureBtn').addEventListener('click', capturePhoto);
        document.getElementById('sendPhotoBtn').addEventListener('click', sendPhoto);
        document.getElementById('vtClose').addEventListener('click', dismissVoting);
        document.getElementById('downloadBtn').addEventListener('click', downloadCard);
        document.getElementById('closeShareBtn').addEventListener('click', closeShareCard);

        document.querySelectorAll('.emoji-btn').forEach(function (btn) {
            btn.addEventListener('click', function () { sendEmoji(btn.getAttribute('data-emoji')); });
        });
        document.querySelectorAll('.phrase-btn').forEach(function (btn) {
            btn.addEventListener('click', function () { sendPhrase(btn.getAttribute('data-phrase')); });
        });
        document.querySelectorAll('.vote-star').forEach(function (btn) {
            btn.addEventListener('click', function () { castVote(Number(btn.getAttribute('data-value'))); });
        });

        if (typeof firebase === 'undefined') {
            document.getElementById('bootError').hidden = false;
            setStatus(false, 'Firebase não carregou');
            return;
        }

        firebase.initializeApp(CFG.firebase);
        gameRef = firebase.database().ref(U.dbPath());
        firebase.database().ref('.info/connected').on('value', function (snap) {
            var on = snap.val() === true;
            setStatus(on, on ? 'Conectado' : 'Reconectando...');
            // Celular que bloqueou a tela ou trocou de app perde a conexão e sai da lista.
            // Ao voltar, entra de novo para os outros verem (convite, Duelo, Cantarola).
            if (on) markPresent();
        });
        // Diferença entre o relógio do celular e o do servidor: sem isso, celular com a
        // hora errada mostraria a votação já encerrada.
        firebase.database().ref('.info/serverTimeOffset').on('value', function (snap) {
            serverOffset = Number(snap.val()) || 0;
        });
        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'visible') {
                markPresent();
                if (voting.tick) voting.tick();
                if (relogio) relogio.medir(3);
            }
        });
        window.addEventListener('pageshow', markPresent);

        lastResultSeen = sessionStorage.getItem(U.storageKey('result')) || '';
        if (!checkSession()) document.getElementById('nameInput').focus();
    }

    function setStatus(online, text) {
        document.getElementById('statusDot').classList.toggle('online', !!online);
        document.getElementById('statusText').textContent = text;
    }

    function checkSession() {
        var id = localStorage.getItem(U.storageKey('id'));
        var name = localStorage.getItem(U.storageKey('name'));
        var photo = localStorage.getItem(U.storageKey('photo'));
        if (!id && !U.roomId()) {
            id = localStorage.getItem('karaoke_id');
            name = localStorage.getItem('karaoke_name');
            photo = localStorage.getItem('karaoke_photo');
        }
        if (!id || !name) return false;
        player.id = id;
        player.name = U.cleanName(name);
        player.photo = U.safeDataImage(photo);
        enterMain();
        return true;
    }

    function joinGame() {
        var name = U.cleanName(document.getElementById('nameInput').value);
        if (!name) {
            showToast('Digite seu nome!', 'error');
            return;
        }
        stopStream(cameraStream);
        cameraStream = null;
        player.id = 'p_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
        player.name = name;
        try {
            localStorage.setItem(U.storageKey('id'), player.id);
            localStorage.setItem(U.storageKey('name'), player.name);
            if (player.photo) localStorage.setItem(U.storageKey('photo'), player.photo);
            else localStorage.removeItem(U.storageKey('photo'));
        } catch (e) {
            showToast('Não deu para salvar a foto neste celular', 'error');
            player.photo = player.photo || null;
        }
        enterMain();
    }

    function enterMain() {
        document.getElementById('userName').textContent = player.name;
        var avatar = document.getElementById('userAvatar');
        avatar.replaceChildren();
        if (player.photo) {
            var img = document.createElement('img');
            img.src = player.photo;
            img.alt = '';
            avatar.appendChild(img);
        } else {
            avatar.textContent = '🎤';
        }
        showScreen('main');
        setupListeners();
    }

    function setupListeners() {
        if (listenersReady) return;
        listenersReady = true;
        relogio = window.KaraokeRelogio.criar(gameRef.child('relogio').push(), firebase.database.ServerValue.TIMESTAMP, function () { return serverOffset; });
        relogio.medir(5);
        var onErr = function (err) {
            console.error(err);
            setStatus(false, 'Sem permissão');
            showToast('O Firebase bloqueou o acesso. Confira as regras.', 'error');
        };
        gameRef.child('queue').on('value', function (snap) { handleQueue(snap.val()); }, onErr);
        gameRef.child('scores').on('value', function (snap) { renderScores(snap.val()); }, onErr);
        gameRef.child('voting').on('value', function (snap) { handleVoting(snap.val()); }, onErr);
        gameRef.child('lastResult').on('value', function (snap) { checkMyResult(snap.val()); }, onErr);
        gameRef.child('mode').on('value', function (snap) { setQuizMode(snap.val()); }, onErr);
        gameRef.child('duel').on('value', function (snap) { handleDuel(snap.val()); }, onErr);
        gameRef.child('participants').on('value', function (snap) {
            participants = snap.val() || {};
            renderInvites(lastQueue);
            if (lastDuel) handleDuel(lastDuel);
        }, onErr);
        gameRef.child('quiz').on('value', function (snap) { handleQuiz(snap.val()); }, onErr);
        document.getElementById('qSingBtn').addEventListener('click', singQuizSong);
        document.getElementById('dVoteA').addEventListener('click', function () { voteDuel('a'); });
        document.getElementById('dVoteB').addEventListener('click', function () { voteDuel('b'); });
        document.getElementById('inviteAccept').addEventListener('click', function () { answerInvite('accepted'); });
        document.getElementById('inviteDecline').addEventListener('click', function () { answerInvite('declined'); });
        document.getElementById('undoDuelBtn').addEventListener('click', undoDuel);
        document.getElementById('voteDuelA').addEventListener('click', function () { castVote('a'); });
        document.getElementById('voteDuelB').addEventListener('click', function () { castVote('b'); });
        document.getElementById('dSearchForm').addEventListener('submit', function (e) {
            e.preventDefault();
            var q = document.getElementById('dSearchInput').value.trim();
            if (q) searchDuelSong(q);
        });
        document.getElementById('dSurprise').addEventListener('click', function () {
            gameRef.child('duel/wantSurprise').set(Date.now());
            document.getElementById('dResults').replaceChildren();
            showToast('A TV vai sortear a música', 'success');
        });
        markPresent();
        if (window.KaraokeNoite) window.KaraokeNoite.ligar({ ref: gameRef, player: player, participantes: function () { return participants; } });
    }

    function markPresent() {
        if (!listenersReady || !player.id || !gameRef) return;
        var ref = gameRef.child('participants/' + player.id);
        ref.onDisconnect().remove();
        ref.set({ name: player.name, photo: player.photo || null, timestamp: firebase.database.ServerValue.TIMESTAMP });
    }

    function resetUser() {
        if (!confirm('Sair e entrar com outro nome?')) return;
        stopCameras();
        if (player.queueId) gameRef.child('queue/' + player.queueId).remove();
        if (player.id) gameRef.child('participants/' + player.id).remove();
        ['id', 'name', 'photo', 'result'].forEach(function (part) {
            localStorage.removeItem(U.storageKey(part));
        });
        if (!U.roomId()) {
            localStorage.removeItem('karaoke_id');
            localStorage.removeItem('karaoke_name');
            localStorage.removeItem('karaoke_photo');
        }
        location.reload();
    }

    function showScreen(name) {
        document.querySelectorAll('.screen').forEach(function (screen) {
            var active = screen.id === name + 'Screen';
            screen.classList.toggle('active', active);
            screen.hidden = !active;
        });
    }

    function showSearch() {
        showScreen('search');
        document.getElementById('searchInput').focus();
    }

    function hideSearch() {
        showScreen('main');
        document.getElementById('searchResults').replaceChildren(statusNode('Digite o nome da música ou cole um link.'));
        document.getElementById('searchInput').value = '';
        document.getElementById('linkInput').value = '';
    }

    async function handlePhoto() {
        var video = document.getElementById('cameraVideo');
        var img = document.getElementById('photoImg');
        var placeholder = document.getElementById('photoPlaceholder');
        var btn = document.getElementById('photoBtn');
        if (!cameraStream) {
            try {
                cameraStream = await openCamera('user');
                video.srcObject = cameraStream;
                video.muted = true;
                video.hidden = false;
                img.hidden = true;
                placeholder.hidden = true;
                btn.textContent = '📸 Capturar';
                btn.classList.add('capturing');
            } catch (e) {
                showToast(cameraError(e), 'error');
            }
            return;
        }
        var data = grabFrame(video, 400, 0.72);
        if (!data) {
            showToast('Aguarde a câmera ligar', 'error');
            return;
        }
        player.photo = data;
        img.src = data;
        img.hidden = false;
        video.hidden = true;
        stopStream(cameraStream);
        cameraStream = null;
        btn.textContent = '🔄 Trocar foto';
        btn.classList.remove('capturing');
    }

    function cameraError(error) {
        if (!window.isSecureContext) return 'A câmera precisa de HTTPS. Abra o site do GitHub Pages.';
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return 'Este navegador não libera a câmera.';
        if (error && error.name === 'NotAllowedError') return 'Permita o uso da câmera para tirar a foto.';
        if (error && error.name === 'NotFoundError') return 'Nenhuma câmera encontrada.';
        return 'Câmera indisponível agora.';
    }

    async function openCamera(facing) {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            throw new Error('unsupported');
        }
        var attempts = facing === 'environment'
            ? [{ video: { facingMode: { ideal: 'environment' } }, audio: false }, { video: true, audio: false }]
            : [{ video: { facingMode: { ideal: 'user' } }, audio: false }, { video: true, audio: false }];
        var last;
        for (var i = 0; i < attempts.length; i++) {
            try {
                return await navigator.mediaDevices.getUserMedia(attempts[i]);
            } catch (e) {
                last = e;
            }
        }
        throw last;
    }

    function grabFrame(video, size, quality) {
        if (!video.videoWidth || !video.videoHeight) return '';
        var canvas = document.getElementById('photoCanvas');
        canvas.width = size;
        canvas.height = size;
        var ctx = canvas.getContext('2d');
        var side = Math.min(video.videoWidth, video.videoHeight);
        var x = (video.videoWidth - side) / 2;
        var y = (video.videoHeight - side) / 2;
        ctx.drawImage(video, x, y, side, side, 0, 0, size, size);
        return canvas.toDataURL('image/jpeg', quality);
    }

    function stopStream(stream) {
        if (!stream) return;
        stream.getTracks().forEach(function (track) { track.stop(); });
    }

    function stopCameras() {
        stopStream(cameraStream);
        stopStream(modalStream);
        cameraStream = null;
        modalStream = null;
    }

    async function openPhotoModal() {
        if (!currentSingerId || player.isMyTurn) {
            showToast('Aguarde alguém cantar', 'error');
            return;
        }
        document.getElementById('photoModal').classList.add('show');
        document.getElementById('photoModalStatus').textContent = '📸 Aponte para o cantor';
        document.getElementById('modalVideo').hidden = false;
        document.getElementById('modalPhoto').hidden = true;
        document.getElementById('photoCaptureActions').hidden = false;
        document.getElementById('photoSendActions').hidden = true;
        try {
            modalStream = await openCamera('environment');
            var video = document.getElementById('modalVideo');
            video.srcObject = modalStream;
            video.muted = true;
        } catch (e) {
            showToast(cameraError(e), 'error');
            closePhotoModal();
        }
    }

    function closePhotoModal() {
        document.getElementById('photoModal').classList.remove('show');
        stopStream(modalStream);
        modalStream = null;
        var video = document.getElementById('modalVideo');
        if (video) video.srcObject = null;
    }

    function capturePhoto() {
        var video = document.getElementById('modalVideo');
        var data = grabFrame(video, 480, 0.62);
        if (!data) {
            showToast('Aguarde a imagem da câmera', 'error');
            return;
        }
        stopStream(modalStream);
        modalStream = null;
        var img = document.getElementById('modalPhoto');
        img.src = data;
        img.hidden = false;
        video.hidden = true;
        document.getElementById('photoModalStatus').textContent = '✅ Foto capturada!';
        document.getElementById('photoCaptureActions').hidden = true;
        document.getElementById('photoSendActions').hidden = false;
        if (navigator.vibrate) navigator.vibrate(40);
    }

    function sendPhoto() {
        var data = U.safeDataImage(document.getElementById('modalPhoto').src);
        if (!data || !currentSingerId) return;
        gameRef.child('photos').push({
            image: data,
            senderName: player.name,
            senderPhoto: player.photo || null,
            singerId: currentSingerId,
            timestamp: Date.now()
        }).then(function () {
            showToast('Foto enviada! 📸', 'success');
            if (navigator.vibrate) navigator.vibrate([40, 30, 40]);
            closePhotoModal();
        }).catch(function () {
            showToast('A foto não foi enviada', 'error');
        });
    }

    function sendApplause() {
        if (!currentSingerId || player.isMyTurn) return;
        if (myApplause >= TAP_CAP) {
            if (!capWarned) {
                capWarned = true;
                showToast('Você já deu os 30 aplausos! Agora mande emojis 😉', 'success');
            }
            return;
        }
        myApplause += 1;
        gameRef.child('applause').transaction(function (current) {
            return (current || 0) + 1;
        });
        gameRef.child('applauseBy/' + player.id).set(myApplause);
        gameRef.child('reactions').push({
            type: 'clap',
            name: player.name,
            photo: player.photo || null,
            timestamp: Date.now()
        });
        updateMyApplause();
        if (navigator.vibrate) navigator.vibrate(20);
    }

    function updateMyApplause() {
        document.getElementById('myApplause').textContent = String(myApplause);
        document.getElementById('myClapFill').style.width = Math.round(100 * Math.min(1, myApplause / TAP_CAP)) + '%';
        document.getElementById('applauseBtn').classList.toggle('maxed', myApplause >= TAP_CAP);
    }

    function sendEmoji(emoji) {
        if (!currentSingerId || player.isMyTurn || !emoji) return;
        gameRef.child('reactions').push({
            type: 'emoji',
            value: emoji,
            name: player.name,
            photo: player.photo || null,
            timestamp: Date.now()
        });
        if (navigator.vibrate) navigator.vibrate(20);
        showToast(emoji + ' enviado!', 'success');
    }

    function sendPhrase(phrase) {
        if (!currentSingerId || player.isMyTurn || !phrase) return;
        gameRef.child('reactions').push({
            type: 'phrase',
            value: phrase,
            name: player.name,
            photo: player.photo || null,
            timestamp: Date.now()
        });
        if (navigator.vibrate) navigator.vibrate(20);
        showToast('"' + phrase + '"', 'success');
    }

    function searchMusic(event) {
        event.preventDefault();
        var query = document.getElementById('searchInput').value.trim();
        if (!query) return;
        if (/youtu(\.be|be\.com)/i.test(query) || /^https?:/i.test(query)) {
            var id = U.parseYouTubeId(query);
            if (!id) {
                showToast('Esse link não parece do YouTube', 'error');
                return;
            }
            useVideoId(id);
            return;
        }
        runSearch(query);
    }

    function usePastedLink(event) {
        event.preventDefault();
        var id = U.parseYouTubeId(document.getElementById('linkInput').value);
        if (!id) {
            showToast('Cole um link válido do YouTube', 'error');
            return;
        }
        useVideoId(id);
    }

    async function useVideoId(id) {
        var title = 'Karaokê';
        try {
            var res = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id));
            if (res.ok) {
                var data = await res.json();
                title = U.decodeHtml(data.title || title);
            }
        } catch (e) {}
        selectMusic(id, title);
    }

    async function runSearch(query) {
        var box = document.getElementById('searchResults');
        box.replaceChildren(statusNode('Buscando versões de karaokê...'));
        var params = new URLSearchParams({
            part: 'snippet',
            maxResults: '8',
            q: query + ' karaoke',
            type: 'video',
            videoEmbeddable: 'true',
            relevanceLanguage: 'pt',
            regionCode: 'BR',
            key: CFG.youtubeApiKey
        });
        try {
            var res = await fetch('https://www.googleapis.com/youtube/v3/search?' + params.toString());
            var data = await res.json();
            if (!res.ok) {
                box.replaceChildren(statusNode(searchError(data) + ' Você também pode colar o link.'));
                return;
            }
            var items = data.items || [];
            if (!items.length) {
                box.replaceChildren(statusNode('Nenhuma versão encontrada. Tente outro nome ou cole o link.'));
                return;
            }
            box.replaceChildren();
            items.forEach(function (item) {
                if (!item.id || !item.id.videoId) return;
                var btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'result-item';
                var thumb = item.snippet && item.snippet.thumbnails
                    ? (item.snippet.thumbnails.medium || item.snippet.thumbnails.default || {})
                    : {};
                if (thumb.url) {
                    var img = document.createElement('img');
                    img.src = thumb.url;
                    img.alt = '';
                    btn.appendChild(img);
                }
                var title = document.createElement('div');
                title.className = 'title';
                var text = U.decodeHtml(item.snippet && item.snippet.title || 'Karaokê');
                title.textContent = text;
                btn.appendChild(title);
                btn.addEventListener('click', function () {
                    selectMusic(item.id.videoId, text);
                });
                box.appendChild(btn);
            });
        } catch (e) {
            box.replaceChildren(statusNode('Sem conexão para buscar. Cole o link do YouTube.'));
        }
    }

    function searchError(data) {
        var reason = data && data.error && data.error.errors && data.error.errors[0] && data.error.errors[0].reason;
        if (reason === 'quotaExceeded') return 'A cota de busca do YouTube acabou hoje.';
        if (reason === 'keyInvalid' || reason === 'accessNotConfigured') return 'A chave do YouTube foi recusada.';
        return 'A busca do YouTube falhou.';
    }

    function statusNode(text) {
        var div = document.createElement('div');
        div.className = 'search-status';
        div.textContent = text;
        return div;
    }

    function selectMusic(videoId, title) {
        if (player.inQueue || player.joining) {
            showToast('Você já está na fila', 'error');
            return;
        }
        if (!/^[\w-]{11}$/.test(videoId)) {
            showToast('Vídeo inválido', 'error');
            return;
        }
        player.joining = true;
        var ref = gameRef.child('queue').push();
        ref.set({
            playerId: player.id,
            odPlayerId: player.id,
            name: player.name,
            photo: player.photo || null,
            song: U.decodeHtml(title).slice(0, 140),
            videoId: videoId,
            timestamp: firebase.database.ServerValue.TIMESTAMP
        }).then(function () {
            player.queueId = ref.key;
            player.inQueue = true;
            player.joining = false;
            hideSearch();
            showToast('Você entrou na fila!', 'success');
            updateButtons();
        }).catch(function (err) {
            player.joining = false;
            console.error(err);
            showToast('Não foi possível entrar na fila', 'error');
        });
    }

    function leaveQueue() {
        if (!player.queueId) return;
        gameRef.child('queue/' + player.queueId).remove().then(function () {
            player.queueId = null;
            player.inQueue = false;
            player.isMyTurn = false;
            wasMyTurn = false;
            showToast('Você saiu da fila', 'success');
            updateButtons();
            document.getElementById('myTurnCard').hidden = true;
            document.getElementById('currentSingerCard').hidden = false;
        }).catch(function () {
            showToast('Não foi possível sair da fila', 'error');
        });
    }

    function handleQueue(queue) {
        lastQueue = queue;
        renderQueue(queue);
        renderCurrentSinger(queue);
        checkMyPosition(queue);
        renderInvites(queue);
    }

    // ---------- Duelo dentro do Karaokê: convidar alguém da sala ----------
    function isDuel(item) {
        return !!(item && item.partner && item.partner.id && item.partnerStatus === 'accepted');
    }

    function duelNames(item) {
        return (item.name || 'Sem nome') + ' ⚔️ ' + (item.partner.name || 'Alguém');
    }

    function renderInvites(queue) {
        var items = queueItems(queue);
        // Convite recebido
        var card = document.getElementById('inviteCard');
        var invite = items.filter(function (it) {
            return it.partner && it.partner.id === player.id && it.partnerStatus !== 'declined' && U.playerKey(it) !== player.id;
        })[0];
        if (invite) {
            card.hidden = false;
            card.dataset.item = invite.id;
            var pos = items.indexOf(invite);
            document.getElementById('inviteSong').textContent = '🎵 ' + U.decodeHtml(invite.song || '');
            if (invite.partnerStatus === 'pending') {
                document.getElementById('inviteTitle').textContent = '⚔️ Convite para duelo';
                document.getElementById('inviteText').textContent = (invite.name || 'Alguém') + ' chamou você para cantar em duelo.';
                document.getElementById('inviteBtns').hidden = false;
                document.getElementById('inviteAccept').disabled = false;
                if (card.dataset.seen !== invite.id) {
                    card.dataset.seen = invite.id;
                    if (navigator.vibrate) navigator.vibrate([200, 80, 200]);
                    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
            } else {
                document.getElementById('inviteTitle').textContent = '⚔️ Duelo combinado';
                document.getElementById('inviteText').textContent = pos === 0
                    ? 'É agora! Você e ' + (invite.name || 'Alguém') + ' estão no palco.'
                    : 'Você vai duelar com ' + (invite.name || 'Alguém') + '. Faltam ' + pos + ' antes de vocês.';
                document.getElementById('inviteBtns').hidden = true;
            }
        } else {
            card.hidden = true;
        }

        // Meu pedido: chamar alguém
        var mine = items.filter(function (it) { return U.playerKey(it) === player.id; })[0];
        var box = document.getElementById('duelInviteCard');
        if (!mine || currentMode !== 'karaoke') {
            box.hidden = true;
            return;
        }
        var prev = lastInviteStatus[mine.id];
        var status = mine.partner && mine.partner.id ? mine.partnerStatus : null;
        if (prev === 'pending' && status === 'declined') showToast((mine.partner.name || 'A pessoa') + ' não pode agora', 'error');
        if (prev === 'pending' && status === 'accepted') {
            showToast((mine.partner.name || 'A pessoa') + ' aceitou o duelo!', 'success');
            if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
        }
        lastInviteStatus[mine.id] = status;
        box.hidden = false;
        var text = document.getElementById('duelInviteText');
        var list = document.getElementById('duelInvitePeople');
        var undo = document.getElementById('undoDuelBtn');
        list.replaceChildren();
        if (status === 'pending' || status === 'accepted') {
            text.textContent = status === 'pending'
                ? 'Esperando ' + mine.partner.name + ' aceitar o duelo...'
                : '✅ ' + mine.partner.name + ' topou! Vocês cantam juntos e a plateia escolhe quem foi melhor.';
            undo.hidden = false;
            return;
        }
        undo.hidden = true;
        text.textContent = (status === 'declined' ? mine.partner.name + ' não pode agora. ' : '') +
            'Chame alguém da sala para dividir a sua música. A pessoa aceita no celular dela.';
        var others = Object.keys(participants).filter(function (id) { return id !== player.id; });
        if (!others.length) {
            list.appendChild(emptyBlock('👥', 'Ninguém mais conectado ainda'));
            return;
        }
        others.forEach(function (id) {
            list.appendChild(personButton(id, participants[id], 'Chamar', function () { sendInvite(mine.id, id); }));
        });
    }

    function personButton(id, p, label, onClick) {
        var row = document.createElement('div');
        row.className = 'd-person';
        var av = document.createElement('div');
        av.className = 'd-av small';
        fillPhoneAvatar(av, p && p.photo);
        var nm = document.createElement('span');
        nm.className = 'd-pname';
        nm.textContent = U.cleanName((p && p.name) || 'Alguém') || 'Alguém';
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'd-pbtn';
        b.textContent = label;
        b.addEventListener('click', function () {
            b.disabled = true;
            onClick();
        });
        row.append(av, nm, b);
        return row;
    }

    function personOf(id) {
        var p = participants[id] || {};
        return { id: id, name: U.cleanName(p.name || 'Alguém') || 'Alguém', photo: U.safeDataImage(p.photo) || null };
    }

    function sendInvite(itemId, id) {
        gameRef.child('queue/' + itemId).update({ partner: personOf(id), partnerStatus: 'pending' }).then(function () {
            showToast('Convite enviado para ' + personOf(id).name, 'success');
        }).catch(function () {
            showToast('Não foi possível chamar', 'error');
        });
    }

    function undoDuel() {
        if (!player.queueId) return;
        gameRef.child('queue/' + player.queueId).update({ partner: null, partnerStatus: null, turn: null });
    }

    function answerInvite(answer) {
        var id = document.getElementById('inviteCard').dataset.item;
        if (!id) return;
        document.getElementById('inviteAccept').disabled = true;
        gameRef.child('queue/' + id + '/partnerStatus').set(answer).then(function () {
            showToast(answer === 'accepted' ? 'Duelo aceito! A TV chama vocês.' : 'Tudo bem, fica para a próxima', 'success');
        }).catch(function () {
            document.getElementById('inviteAccept').disabled = false;
            showToast('Não foi possível responder', 'error');
        });
    }

    function queueItems(queue) {
        if (!queue) return [];
        return Object.keys(queue).map(function (id) {
            return Object.assign({ id: id }, queue[id]);
        }).sort(function (a, b) {
            return (a.timestamp || 0) - (b.timestamp || 0);
        });
    }

    function renderQueue(queue) {
        var list = document.getElementById('queueList');
        var items = queueItems(queue);
        list.replaceChildren();
        if (!items.length) {
            list.appendChild(emptyBlock('🎵', 'Fila vazia'));
            return;
        }
        items.forEach(function (item, index) {
            var mine = U.playerKey(item) === player.id;
            var row = document.createElement('div');
            row.className = 'queue-item' + (mine ? ' me' : '');
            var pos = document.createElement('div');
            pos.className = 'pos';
            pos.textContent = String(index + 1);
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
            name.textContent = (isDuel(item) ? duelNames(item) : (item.name || 'Sem nome')) + (mine ? ' (você)' : '');
            var song = document.createElement('div');
            song.className = 'song';
            song.textContent = U.decodeHtml(item.song || '');
            info.append(name, song);
            row.append(pos, avatar, info);
            list.appendChild(row);
        });
    }

    function renderCurrentSinger(queue) {
        var box = document.getElementById('currentSinger');
        var interaction = document.getElementById('interactionSection');
        var items = queueItems(queue);
        if (!items.length) {
            box.replaceChildren(emptyBlock('🎤', 'Ninguém cantando'));
            interaction.classList.remove('active');
            currentSingerId = null;
            return;
        }
        var first = items[0];
        if (currentSingerId !== first.id) {
            myApplause = 0;
            capWarned = false;
            updateMyApplause();
        }
        currentSingerId = first.id;
        var card = document.createElement('div');
        card.className = 'current-singer';
        var label = document.createElement('div');
        label.className = 'label';
        label.textContent = isDuel(first) ? '⚔️ Duelo no palco' : 'No palco';
        var name = document.createElement('div');
        name.className = 'name';
        name.textContent = isDuel(first) ? duelNames(first) : (first.name || 'Sem nome');
        var song = document.createElement('div');
        song.className = 'song';
        song.textContent = U.decodeHtml(first.song || '');
        card.append(label, name, song);
        box.replaceChildren(card);
        var mine = U.playerKey(first) === player.id || (isDuel(first) && first.partner.id === player.id);
        interaction.classList.toggle('active', !mine);
    }

    function checkMyPosition(queue) {
        var previousTurn = wasMyTurn;
        var statusEl = document.getElementById('userStatus');
        var myTurnCard = document.getElementById('myTurnCard');
        var singerCard = document.getElementById('currentSingerCard');
        player.inQueue = false;
        player.isMyTurn = false;
        var items = queueItems(queue);
        if (!items.length) {
            statusEl.textContent = 'Assistindo';
            statusEl.className = 'user-status';
            myTurnCard.hidden = true;
            singerCard.hidden = false;
            wasMyTurn = false;
            updateButtons();
            return;
        }
        var myIndex = items.findIndex(function (item) { return U.playerKey(item) === player.id; });
        var turnTitle = myTurnCard.querySelector('h2');
        var turnText = myTurnCard.querySelector('p');
        turnTitle.textContent = 'É a sua vez!';
        turnText.textContent = 'Olhe para a TV e cante.';
        var first = items[0];
        if (isDuel(first) && (myIndex === 0 || first.partner.id === player.id)) {
            var meSide = myIndex === 0 ? 'a' : 'b';
            var otherName = meSide === 'a' ? first.partner.name : first.name;
            turnTitle.textContent = '⚔️ É o seu duelo!';
            turnText.textContent = !first.turn ? 'Você e ' + otherName + ' no palco. Olhe para a TV.'
                : (first.turn === meSide ? '🎤 Sua vez! Cante agora.' : 'Vez de ' + otherName + '. Prepare a próxima parte.');
            if (first.turn === meSide && first.turn !== myTurnCard.dataset.turn && navigator.vibrate) navigator.vibrate(150);
            myTurnCard.dataset.turn = first.turn || '';
        }
        if (myIndex !== 0 && isDuel(first) && first.partner.id === player.id) {
            player.isMyTurn = true;
            statusEl.textContent = '⚔️ Seu duelo!';
            statusEl.className = 'user-status singing';
            myTurnCard.hidden = false;
            document.getElementById('myTurnSong').textContent = U.decodeHtml(first.song || '');
            singerCard.hidden = true;
            if (!previousTurn && navigator.vibrate) navigator.vibrate([180, 80, 180]);
            if (myIndex > 0) {
                player.inQueue = true;
                player.queueId = items[myIndex].id;
            }
        } else if (myIndex === 0) {
            player.inQueue = true;
            player.isMyTurn = true;
            player.queueId = items[0].id;
            statusEl.textContent = '🎤 Sua vez!';
            statusEl.className = 'user-status singing';
            myTurnCard.hidden = false;
            document.getElementById('myTurnSong').textContent = U.decodeHtml(items[0].song || '');
            singerCard.hidden = true;
            if (!previousTurn && navigator.vibrate) navigator.vibrate([180, 80, 180]);
        } else if (myIndex > 0) {
            player.inQueue = true;
            player.queueId = items[myIndex].id;
            statusEl.textContent = '#' + (myIndex + 1) + ' na fila';
            statusEl.className = 'user-status queue';
            myTurnCard.hidden = true;
            singerCard.hidden = false;
        } else {
            statusEl.textContent = 'Assistindo';
            statusEl.className = 'user-status';
            myTurnCard.hidden = true;
            singerCard.hidden = false;
        }
        wasMyTurn = player.isMyTurn;
        updateButtons();
    }

    function updateButtons() {
        var joinBtn = document.getElementById('joinQueueBtn');
        var leaveBtn = document.getElementById('leaveQueueBtn');
        var info = document.getElementById('dockInfo');
        var status = document.getElementById('userStatus').textContent;
        if (player.isMyTurn) info.textContent = '🎤 É a sua vez! Olhe para a TV.';
        else if (player.inQueue) info.textContent = 'Você está na fila: ' + status.replace('#', '') + '. A TV avisa a sua vez.';
        else info.textContent = 'Escolha uma música e entre na fila';
        document.getElementById('dock').classList.toggle('turn', player.isMyTurn);
        if (player.isMyTurn) {
            joinBtn.hidden = true;
            leaveBtn.hidden = true;
        } else if (player.inQueue) {
            joinBtn.hidden = true;
            leaveBtn.hidden = false;
        } else {
            joinBtn.hidden = false;
            leaveBtn.hidden = true;
        }
    }

    // ---------- Hora de votar: tela cheia, por cima de qualquer tela do celular ----------
    var STAR_LABELS = ['', 'Fraco', 'Regular', 'Bom!', 'Ótimo!', 'Incrível!'];
    var SPLASH_MS = 1500;

    function freshVote() {
        return { id: null, value: null, sent: false, failed: false, duel: false, names: {}, startTime: 0, seconds: 30, over: false, nudged: {}, tick: null };
    }

    function handleVoting(data) {
        if (!data || !data.active) {
            endVoting();
            return;
        }
        document.getElementById('interactionSection').classList.remove('active');
        var singerKey = data.playerId || '';
        var mine = (singerKey && singerKey === player.id) ||
            (data.singerId && data.singerId === player.queueId) ||
            (data.duel && data.partnerId === player.id);
        if (mine) {
            endVoting();
            return;
        }
        if (!data.startTime) return;
        var id = (data.round || '') + '|' + (data.singerId || '');
        var isNew = id !== voting.id;
        if (isNew) {
            endVoting();
            voting.id = id;
            voting.duel = !!data.duel;
            voting.names = { a: data.singerName || 'A', b: data.partnerName || 'B' };
        }
        voting.startTime = Number(data.startTime) || 0;
        // TV antiga não manda "seconds" e fecha em 20.
        voting.seconds = Number(data.seconds) || 20;
        // Recarregou a página ou voltou do bloqueio: o voto que já está no banco vale.
        var saved = data.votes && data.votes[player.id];
        if (saved && voting.value === null) {
            voting.value = saved;
            voting.sent = true;
        }
        if (isNew) openVoting(data);
        else paintVote();
    }

    function voteLeft() {
        return voting.seconds - Math.max(0, Date.now() + serverOffset - voting.startTime) / 1000;
    }

    function openVoting(data) {
        // Votação esquecida (TV fechada no meio): não prende o celular.
        if (voteLeft() <= 0) { voting.over = true; return; }
        var el = document.getElementById('votingCard');
        document.getElementById('vtTitle').textContent = 'Hora de votar!';
        document.getElementById('votingFor').textContent = voting.duel ? voting.names.a + ' ⚔️ ' + voting.names.b : (data.singerName || '');
        document.getElementById('votingSong').textContent = U.decodeHtml(data.singerSong || '');
        document.getElementById('vtAsk').textContent = voting.duel ? 'Quem cantou melhor?' : 'Que nota você dá?';
        document.getElementById('votingStars').hidden = voting.duel;
        document.getElementById('voteDuelBtns').hidden = !voting.duel;
        document.getElementById('voteDuelA').textContent = 'A · ' + voting.names.a;
        document.getElementById('voteDuelB').textContent = 'B · ' + voting.names.b;
        var avatar = document.getElementById('vtAvatar');
        var photo = U.safeDataImage(data.singerPhoto);
        avatar.replaceChildren();
        if (photo) {
            var img = document.createElement('img');
            img.src = photo;
            img.alt = '';
            avatar.appendChild(img);
        } else {
            avatar.textContent = voting.duel ? '⚔️' : '🎤';
        }
        // Fecha o teclado de quem estava escolhendo música.
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
        el.hidden = false;
        document.body.classList.add('vt-open');
        paintVote();
        if (voting.value === null) {
            // A abertura também segura o dedo de quem ainda estava aplaudindo.
            var splash = document.getElementById('vtSplash');
            splash.hidden = false;
            clearTimeout(splashTimer);
            splashTimer = setTimeout(function () { splash.hidden = true; }, SPLASH_MS);
            buzz([220, 90, 220, 90, 380]);
        }
        try { el.focus({ preventScroll: true }); } catch (e) {}
        startVoteTimer();
    }
    var splashTimer = null;

    function buzz(pattern) {
        if (navigator.vibrate) { try { navigator.vibrate(pattern); } catch (e) {} }
    }

    function startVoteTimer() {
        clearInterval(voteTimer);
        voting.tick = function () {
            if (voting.over) return;
            var left = voteLeft();
            var shown = Math.max(0, Math.min(voting.seconds, Math.ceil(left)));
            var timerEl = document.getElementById('voteTimerBig');
            var el = document.getElementById('votingCard');
            timerEl.textContent = String(shown);
            document.getElementById('vtBar').style.width = Math.max(0, Math.min(100, 100 * left / voting.seconds)) + '%';
            var missing = voting.value === null;
            el.classList.toggle('urgent', missing && shown <= 10);
            // Quem ainda não votou é chamado de novo na metade do tempo e nos 10 s finais.
            if (missing && shown > 0) {
                [Math.round(voting.seconds / 2), 10, 5].forEach(function (mark) {
                    if (shown === mark && !voting.nudged[mark]) {
                        voting.nudged[mark] = true;
                        buzz([200, 80, 200]);
                    }
                });
                if (shown <= 10) document.getElementById('vtTitle').textContent = 'Falta o seu voto!';
            }
            if (left <= 0) {
                voting.over = true;
                clearInterval(voteTimer);
                paintVote();
                // Se a TV não fechar a votação, a tela sai sozinha.
                overTimer = setTimeout(hideVoting, 2500);
            }
        };
        voting.tick();
        voteTimer = setInterval(function () { if (voting.tick) voting.tick(); }, 250);
    }
    var overTimer = null;

    // Um toque já vale o voto. Dá para mudar até o tempo acabar; conta só o último.
    function castVote(value) {
        if (!value || !voting.id || voting.over || !player.id || voteLeft() <= 0) return;
        if (!document.getElementById('vtSplash').hidden) return;
        if (voting.value === value && !voting.failed) return;
        var round = voting;
        var before = { value: voting.value, sent: voting.sent };
        voting.value = value;
        voting.sent = false;
        voting.failed = false;
        paintVote();
        buzz(40);
        gameRef.child('voting/votes/' + player.id).set(value).then(function () {
            if (voting !== round || voting.value !== value) return;
            voting.sent = true;
            paintVote();
            buzz([80, 40, 80]);
        }).catch(function () {
            if (voting !== round || voting.value !== value) return;
            voting.value = before.value;
            voting.sent = before.sent;
            voting.failed = true;
            paintVote();
        });
    }

    function paintVote() {
        var el = document.getElementById('votingCard');
        var v = voting.value;
        var has = v !== null;
        el.classList.toggle('voted', has && voting.sent);
        el.classList.toggle('picked', has);
        if (has) el.classList.remove('urgent');
        document.querySelectorAll('.vote-star').forEach(function (star) {
            var n = Number(star.getAttribute('data-value'));
            star.classList.toggle('active', !voting.duel && has && n <= Number(v));
            star.setAttribute('aria-checked', !voting.duel && has && n === Number(v) ? 'true' : 'false');
            star.disabled = voting.over;
        });
        ['a', 'b'].forEach(function (k) {
            var b = document.getElementById('voteDuel' + k.toUpperCase());
            b.classList.toggle('picked', voting.duel && v === k);
            b.disabled = voting.over;
        });
        var status = document.getElementById('vtStatus');
        status.replaceChildren();
        var line = function (tag, text) {
            var n = document.createElement(tag);
            n.textContent = text;
            status.appendChild(n);
        };
        if (voting.over) {
            line('b', has ? (voting.sent ? '✓ Seu voto valeu!' : 'Seu voto não chegou a tempo') : 'Tempo encerrado');
            line('span', 'Olhe o resultado na TV');
        } else if (voting.failed) {
            line('b', 'Seu voto não foi enviado');
            line('span', 'Toque de novo');
        } else if (has) {
            var what = voting.duel ? voting.names[v] : v + (Number(v) === 1 ? ' estrela' : ' estrelas') + ' · ' + STAR_LABELS[Number(v)];
            line('b', voting.sent ? '✓ Voto enviado!' : 'Enviando...');
            line('span', what);
            line('small', 'Dá para mudar até o tempo acabar');
        } else {
            line('b', voting.duel ? 'Toque em quem cantou melhor' : 'Toque em uma estrela');
        }
        if (has) document.getElementById('vtTitle').textContent = voting.sent ? 'Obrigado!' : 'Hora de votar!';
        document.getElementById('vtClose').hidden = !(has && voting.sent) || voting.over;
    }

    function dismissVoting() {
        hideVoting();
    }

    function hideVoting() {
        document.getElementById('votingCard').hidden = true;
        document.getElementById('vtSplash').hidden = true;
        document.body.classList.remove('vt-open');
    }

    function endVoting() {
        clearInterval(voteTimer);
        clearTimeout(splashTimer);
        clearTimeout(overTimer);
        hideVoting();
        document.getElementById('votingCard').classList.remove('urgent', 'voted', 'picked');
        voting = freshVote();
    }

    function checkMyResult(result) {
        if (!result || !result.finishedAt || !result.playerId) return;
        if (result.playerId !== player.id) return;
        if (Math.abs(Date.now() - result.finishedAt) > 15 * 60 * 1000) return;
        if (String(result.finishedAt) === lastResultSeen) return;
        lastResultSeen = String(result.finishedAt);
        try { sessionStorage.setItem(U.storageKey('result'), lastResultSeen); } catch (e) {}
        showShareCard(result);
    }

    function showShareCard(result) {
        document.getElementById('shareName').textContent = result.singerName || player.name;
        document.getElementById('shareSong').textContent = U.decodeHtml(result.singerSong || '');
        var applause = Number(result.applause) || 0;
        document.getElementById('shareApplauseCount').textContent = String(applause);
        var fill = typeof result.applauseScore === 'number' ? result.applauseScore / 30 : applause / 500;
        document.getElementById('shareApplauseFill').style.width = Math.round(Math.min(1, fill) * 100) + '%';

        var avg = parseFloat(result.voteAvg);
        if (isNaN(avg)) avg = 0;
        document.getElementById('shareAvgText').textContent = result.voteAvg || '0';
        var stars = document.getElementById('shareStars');
        stars.replaceChildren();
        var full = Math.round(avg);
        for (var i = 0; i < 5; i++) {
            var star = document.createElement('span');
            star.className = 'star' + (i >= full ? ' empty' : '');
            star.textContent = '⭐';
            stars.appendChild(star);
        }
        document.getElementById('sharePoints').textContent = String(result.totalScore || 0);

        var photo = U.safeDataImage(result.singerPhoto) || player.photo;
        var img = document.getElementById('sharePhotoImg');
        var fallback = document.getElementById('shareNoPhoto');
        if (photo) {
            img.src = photo;
            img.hidden = false;
            fallback.hidden = true;
        } else {
            img.removeAttribute('src');
            img.hidden = true;
            fallback.hidden = false;
        }
        document.getElementById('shareCard').classList.add('show');
        if (navigator.vibrate) navigator.vibrate([80, 40, 80, 40, 120]);
    }

    function closeShareCard() {
        document.getElementById('shareCard').classList.remove('show');
    }

    async function downloadCard() {
        if (typeof html2canvas !== 'function') {
            showToast('Não foi possível gerar a imagem', 'error');
            return;
        }
        try {
            var canvas = await html2canvas(document.getElementById('sharePreview'), {
                backgroundColor: null,
                scale: 2,
                useCORS: true,
                logging: false
            });
            var blob = await new Promise(function (resolve) { canvas.toBlob(resolve, 'image/png'); });
            if (!blob) throw new Error('imagem vazia');
            var safeName = (player.name || 'veloso').replace(/[^\w\-]+/g, '-').slice(0, 24);
            var file = new File([blob], 'karaoke-' + safeName + '.png', { type: 'image/png' });
            if (navigator.canShare && navigator.canShare({ files: [file] })) {
                await navigator.share({ files: [file], title: 'Karaokê' });
                showToast('Imagem pronta', 'success');
                return;
            }
            var link = document.createElement('a');
            link.download = file.name;
            link.href = URL.createObjectURL(blob);
            link.click();
            setTimeout(function () { URL.revokeObjectURL(link.href); }, 2500);
            showToast('Imagem salva!', 'success');
        } catch (e) {
            if (e && e.name === 'AbortError') return;
            console.error(e);
            showToast('Não foi possível salvar a imagem', 'error');
        }
    }

    // ---------- Duelo no celular ----------
    var duelState = { id: null, voted: false, lastTurn: null, phase: null };

    var lastDuel = null;

    function handleDuel(d) {
        lastDuel = d;
        var card = document.getElementById('duelCard');
        var setupBox = document.getElementById('dSetup');
        if (d && d.phase === 'setup') {
            renderDuelSetup(d);
            return;
        }
        setupBox.hidden = true;
        if (!d || !d.a || !d.b) { card.hidden = true; return; }
        card.hidden = false;
        if (d.id !== duelState.id) {
            duelState = { id: d.id, voted: false, lastTurn: null, phase: null };
        }
        var meA = d.a.id === player.id;
        var meB = d.b.id === player.id;
        var me = meA ? 'a' : (meB ? 'b' : null);
        var other = me ? d[me === 'a' ? 'b' : 'a'] : null;
        var title = document.getElementById('dTitle');
        var text = document.getElementById('dText');
        var btns = document.getElementById('dVoteBtns');
        document.getElementById('dNameA').textContent = d.a.name;
        document.getElementById('dNameB').textContent = d.b.name;
        fillPhoneAvatar(document.getElementById('dAvA'), d.a.photo);
        fillPhoneAvatar(document.getElementById('dAvB'), d.b.photo);
        document.getElementById('dSong').textContent = d.song ? '🎵 ' + (d.song.a ? d.song.t + ' — ' + d.song.a : (d.song.title || d.song.t)) : '';
        document.getElementById('dSideA').classList.toggle('turn', d.phase === 'singing' && d.turn === 'a');
        document.getElementById('dSideB').classList.toggle('turn', d.phase === 'singing' && d.turn === 'b');
        btns.hidden = true;
        card.classList.toggle('mine', !!me);
        if (d.phase === 'draw') {
            title.textContent = me ? '⚔️ Seu duelo vai começar!' : '⚔️ Duelo marcado!';
            text.textContent = me ? 'Você vai duelar com ' + other.name + '. Pegue o microfone!' : 'Prepare os aplausos.';
            if (me && duelState.phase !== 'draw' && navigator.vibrate) navigator.vibrate([200, 80, 200, 80, 200]);
        } else if (d.phase === 'singing') {
            var turnName = d[d.turn] ? d[d.turn].name : '';
            title.textContent = '⚔️ Duelo valendo!';
            text.textContent = me ? (d.turn === me ? '🎤 Sua vez! Cante agora.' : 'Vez de ' + turnName + '. Prepare a próxima parte.') : 'Vez de ' + turnName + '.';
            if (me && d.turn === me && duelState.lastTurn !== d.turn && navigator.vibrate) navigator.vibrate(150);
            duelState.lastTurn = d.turn;
        } else if (d.phase === 'voting') {
            title.textContent = '🗳 Quem cantou melhor?';
            if (me) {
                text.textContent = 'A plateia está votando. Torça!';
            } else if (duelState.voted) {
                text.textContent = 'Voto enviado! Veja o resultado na TV.';
            } else {
                text.textContent = 'Toque em quem ganhou o duelo.';
                btns.hidden = false;
                document.getElementById('dVoteA').textContent = 'A · ' + d.a.name;
                document.getElementById('dVoteB').textContent = 'B · ' + d.b.name;
            }
            if (duelState.phase !== 'voting' && navigator.vibrate) navigator.vibrate([100, 50, 100]);
        } else if (d.phase === 'result') {
            if (d.winner === 'tie') {
                title.textContent = '🤝 Empate!';
                text.textContent = d.votesA + ' a ' + d.votesB + '. Os dois levam pontos.';
            } else {
                var w = d[d.winner];
                title.textContent = me ? (d.winner === me ? '🏆 Você venceu!' : '👏 Foi por pouco!') : '🏆 ' + w.name + ' venceu!';
                text.textContent = d.votesA + ' a ' + d.votesB + ' na votação.';
            }
        }
        duelState.phase = d.phase;
    }

    function renderDuelSetup(d) {
        var card = document.getElementById('duelCard');
        card.hidden = currentMode !== 'duel';
        document.getElementById('dVoteBtns').hidden = true;
        document.getElementById('dSetup').hidden = false;
        ['a', 'b'].forEach(function (k) {
            var p = d[k];
            var K = k.toUpperCase();
            document.getElementById('dName' + K).textContent = p ? p.name : 'Escolha';
            fillPhoneAvatar(document.getElementById('dAv' + K), p && p.photo);
            if (!p) document.getElementById('dAv' + K).textContent = '?';
            document.getElementById('dSide' + K).classList.toggle('turn', !!p);
        });
        var me = d.a && d.a.id === player.id ? 'a' : (d.b && d.b.id === player.id ? 'b' : null);
        card.classList.toggle('mine', !!me);
        document.getElementById('dTitle').textContent = '⚔️ Montando o duelo';
        document.getElementById('dSong').textContent = d.song && d.song.videoId
            ? '🎵 ' + (d.song.a ? d.song.t + ' — ' + d.song.a : (d.song.title || d.song.t))
            : '🎵 Música ainda não escolhida';
        var people = document.getElementById('dPeople');
        people.replaceChildren();
        var songBox = document.getElementById('dSongBox');
        if (me) {
            var other = d[me === 'a' ? 'b' : 'a'];
            document.getElementById('dText').textContent = other
                ? 'Você vai duelar com ' + other.name + '. Escolha a música ou peça uma surpresa.'
                : 'Você está no duelo. Agora escolha quem vai cantar com você.';
            songBox.hidden = false;
            if (!other) addChallengeList(people, d, me);
        } else {
            songBox.hidden = true;
            document.getElementById('dText').textContent = 'Desafie alguém da sala para cantar com você:';
            addChallengeList(people, d, null);
        }
    }

    function addChallengeList(box, d, me) {
        var taken = [d.a && d.a.id, d.b && d.b.id];
        var others = Object.keys(participants).filter(function (id) { return id !== player.id && taken.indexOf(id) === -1; });
        if (!others.length) {
            box.appendChild(emptyBlock('👥', 'Ninguém mais livre agora'));
            return;
        }
        others.forEach(function (id) {
            box.appendChild(personButton(id, participants[id], 'Desafiar', function () {
                var upd = {};
                if (me) upd[me === 'a' ? 'b' : 'a'] = personOf(id);
                else { upd.a = personOf(player.id); upd.b = personOf(id); }
                gameRef.child('duel').update(upd).then(function () {
                    showToast('Desafio na TV: você x ' + personOf(id).name, 'success');
                });
            }));
        });
    }

    function searchDuelSong(query) {
        var box = document.getElementById('dResults');
        var seq = ++duelSearchSeq;
        box.replaceChildren(statusNode('Buscando versões de karaokê...'));
        var params = new URLSearchParams({
            part: 'snippet', maxResults: '4', q: query + ' karaoke', type: 'video',
            videoEmbeddable: 'true', relevanceLanguage: 'pt', regionCode: 'BR', key: CFG.youtubeApiKey
        });
        var run = typeof window.__ytSearchStub === 'function'
            ? Promise.resolve({ items: window.__ytSearchStub(query).map(function (it) { return { id: { videoId: it.id }, snippet: { title: it.title } }; }) })
            : fetch('https://www.googleapis.com/youtube/v3/search?' + params.toString()).then(function (r) { return r.json(); });
        run.then(function (data) {
            if (seq !== duelSearchSeq) return;
            var items = ((data && data.items) || []).filter(function (i) { return i.id && i.id.videoId; });
            box.replaceChildren();
            if (!items.length) { box.appendChild(statusNode('Nada encontrado. Tente outro nome.')); return; }
            items.forEach(function (item) {
                var text = U.decodeHtml(item.snippet && item.snippet.title || 'Karaokê');
                var b = document.createElement('button');
                b.type = 'button';
                b.className = 'result-item';
                var th = item.snippet && item.snippet.thumbnails && (item.snippet.thumbnails.medium || item.snippet.thumbnails.default);
                if (th && th.url) {
                    var img = document.createElement('img');
                    img.src = th.url;
                    img.alt = '';
                    b.appendChild(img);
                }
                var t = document.createElement('div');
                t.className = 'title';
                t.textContent = text;
                b.appendChild(t);
                b.addEventListener('click', function () {
                    gameRef.child('duel/song').set({ t: text, a: '', videoId: item.id.videoId, title: text });
                    box.replaceChildren();
                    document.getElementById('dSearchInput').value = '';
                    showToast('Música escolhida!', 'success');
                });
                box.appendChild(b);
            });
        }).catch(function () {
            if (seq === duelSearchSeq) box.replaceChildren(statusNode('Sem conexão para buscar.'));
        });
    }

    function fillPhoneAvatar(node, photo) {
        node.replaceChildren();
        var src = U.safeDataImage(photo);
        if (src) {
            var img = document.createElement('img');
            img.src = src;
            img.alt = '';
            node.appendChild(img);
        } else {
            node.textContent = '🎤';
        }
    }

    function voteDuel(side) {
        if (duelState.voted || !duelState.id || !player.id) return;
        duelState.voted = true;
        gameRef.child('duel/votes/' + player.id).set(side).then(function () {
            if (navigator.vibrate) navigator.vibrate([60, 30, 60]);
            document.getElementById('dVoteBtns').hidden = true;
            document.getElementById('dText').textContent = 'Voto enviado! Veja o resultado na TV.';
        }).catch(function () {
            duelState.voted = false;
            showToast('O voto não foi enviado', 'error');
        });
    }

    // ---------- Qual é a Música no celular ----------
    var VARIANT_NAMES = { quiz: '🎵 Qual é a música?', artist: '🎙️ Quem canta essa?', hum: '🎶 Cantarola' };

    function setQuizMode(mode) {
        currentMode = mode || 'karaoke';
        var alt = !!mode && mode !== 'karaoke';
        quizMode = alt && mode !== 'duel';
        document.body.classList.toggle('quiz-mode', alt);
        if (!quizMode || (mode !== 'quiz' && !quizNow)) document.getElementById('quizCard').hidden = true;
        if (mode !== 'duel') document.getElementById('duelCard').hidden = true;
        if (mode === 'quiz' && !quizNow) showQuizWait();
        renderInvites(lastQueue);
    }

    function handleQuiz(q) {
        var card = document.getElementById('quizCard');
        quizNow = q || null;
        if (!q && currentMode === 'quiz') { showQuizWait(); return; }
        if (!q || !quizMode) {
            card.hidden = true;
            clearInterval(quizState.timer);
            return;
        }
        card.hidden = false;
        quizState.last = q;
        if (q.phase !== 'playing' || q.id !== quizState.id) showTap(0, '');
        renderQuizBoard(q);
        document.getElementById('qVideoBtn').hidden = true;
        var opts = document.getElementById('qOptions');
        var result = document.getElementById('qResult');
        var sing = document.getElementById('qSingBtn');
        var hint = document.getElementById('qHint');
        document.getElementById('qRound').textContent = q.phase === 'end' ? 'Fim de jogo' : 'Rodada ' + (q.round || 1) + ' de ' + (q.total || 10);
        if (q.phase === 'end') {
            clearInterval(quizState.timer);
            document.getElementById('qTimer').textContent = '';
            document.getElementById('qTitle').textContent = '🏆 Quem conhece mais música?';
            hint.textContent = 'Veja o pódio na TV.';
            opts.replaceChildren();
            quizState.id = null;
            if (q.board) { showQuizEnd(q, opts, hint); result.hidden = true; sing.hidden = true; return; }
            (q.top || []).forEach(function (row, i) {
                var d = document.createElement('div');
                d.className = 'quiz-final';
                d.textContent = ['🥇', '🥈', '🥉'][i] + ' ' + row.name + ' · ' + row.points + ' pts';
                opts.appendChild(d);
            });
            result.hidden = true;
            sing.hidden = true;
            return;
        }
        if (q.id !== quizState.id) {
            quizState.id = q.id;
            quizState.answered = false;
            quizState.choice = -1;
            quizState.seenAt = Date.now();
            quizState.arrived = false;
            result.hidden = true;
            sing.hidden = true;
            var amHummer = q.variant === 'hum' && q.hummerId === player.id;
            quizState.hummer = amHummer;
            document.getElementById('qTitle').textContent = VARIANT_NAMES[q.variant] || VARIANT_NAMES.quiz;
            hint.textContent = q.variant === 'hum'
                ? (q.question || 'Que música é essa?') + ' Quanto mais rápido, mais pontos.'
                : (q.variant === 'artist' ? 'Ouça na TV e toque em quem canta.' : 'Ouça na TV e toque na resposta.') + ' Quanto mais rápido, mais pontos.';
            opts.replaceChildren();
            if (amHummer) {
                var secret = document.createElement('div');
                secret.className = 'hum-secret';
                var s1 = document.createElement('p');
                s1.textContent = 'Sua vez de cantarolar! Só você vê:';
                var s2 = document.createElement('strong');
                s2.textContent = (q.secret && q.secret.t) || '';
                var s3 = document.createElement('span');
                s3.textContent = (q.secret && q.secret.a) || '';
                var s4 = document.createElement('p');
                s4.className = 'hum-rule';
                s4.textContent = 'Cantarole a melodia sem falar a letra. Você ganha 30 pontos por pessoa que acertar.';
                secret.append(s1, s2, s3, s4);
                opts.appendChild(secret);
                hint.textContent = 'Esconda a tela e capriche no "lá-lá-lá" 🎶';
                if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
                startQuizTimer(Number(q.seconds) || 40);
                if (q.phase === 'reveal') showQuizReveal(q);
                return;
            }
            (q.options || []).forEach(function (label, i) {
                var b = document.createElement('button');
                b.type = 'button';
                b.className = 'quiz-btn q' + i;
                var letter = document.createElement('b');
                letter.textContent = 'ABCD'[i];
                var parts = String(label).split(' — ');
                var t = document.createElement('span');
                t.textContent = parts[0];
                if (parts[1]) {
                    var a = document.createElement('small');
                    a.textContent = parts[1];
                    t.appendChild(a);
                }
                b.append(letter, t);
                b.addEventListener('click', function (e) { answerQuiz(i, e); });
                opts.appendChild(b);
            });
            if (navigator.vibrate) navigator.vibrate(60);
            startQuizTimer(Number(q.seconds) || 25);
        }
        if (q.phase === 'reveal') showQuizReveal(q);
    }

    // ---------- Placar da partida no celular ----------
    // Vem pronto da TV (posição e pontos), então os dois mostram sempre a mesma conta.
    function renderQuizBoard(q) {
        var box = document.getElementById('qBoard');
        var rows = (q && q.board) || [];
        box.replaceChildren();
        box.hidden = !rows.length;
        if (!rows.length) return;
        var me = rows.filter(function (r) { return r.id === player.id; })[0];
        var head = document.createElement('div');
        head.className = 'qb-me';
        if (me && me.points > 0) {
            var b = document.createElement('b');
            b.textContent = me.place + 'º';
            var t = document.createElement('span');
            t.textContent = q.phase === 'end' ? 'Você terminou com ' + me.points + ' pontos' : 'Você está com ' + me.points + ' pontos';
            head.append(b, t);
        } else {
            head.textContent = q.phase === 'end' ? 'Você não pontuou desta vez' : 'Você ainda não pontuou';
        }
        var title = document.createElement('h3');
        title.textContent = q.phase === 'end' ? 'Placar final' : 'Placar da partida';
        var list = document.createElement('ol');
        rows.forEach(function (r) {
            var li = document.createElement('li');
            if (r.id === player.id) li.className = 'me';
            var pos = document.createElement('b');
            pos.textContent = r.points > 0 ? (['🥇', '🥈', '🥉'][r.place - 1] || r.place + 'º') : '–';
            var av = document.createElement('span');
            av.className = 'qb-av';
            boardAvatar(av, r);
            var nm = document.createElement('span');
            nm.className = 'qb-name';
            nm.textContent = r.name;
            var pts = document.createElement('span');
            pts.className = 'qb-pts';
            pts.textContent = r.points;
            li.append(pos, av, nm, pts);
            list.appendChild(li);
        });
        box.append(head, title, list);
    }

    // Foto de quem está na sala, guardada neste celular enquanto a página estiver aberta.
    function boardAvatar(node, r) {
        var p = participants[r.id];
        var src = U.safeDataImage((p && p.photo) || boardPhotos[r.id] || (r.id === player.id && player.photo) || '');
        if (src) {
            boardPhotos[r.id] = src;
            var img = document.createElement('img');
            img.src = src;
            img.alt = '';
            node.replaceChildren(img);
        } else {
            node.textContent = (Array.from(r.name || '?')[0] || '?').toUpperCase();
        }
    }

    function showQuizEnd(q, opts, hint) {
        var champs = (q.champs || []).map(function (id) {
            return q.board.filter(function (r) { return r.id === id; })[0];
        }).filter(Boolean);
        var won = champs.some(function (c) { return c.id === player.id; });
        document.getElementById('qTitle').textContent = !champs.length ? 'Ninguém pontuou desta vez'
            : won ? (champs.length > 1 ? '🏆 Você empatou em primeiro!' : '🏆 Você ganhou!')
            : champs.length > 1 ? '🏆 Empate no primeiro lugar!' : '🏆 ' + champs[0].name + ' ganhou!';
        hint.textContent = champs.length ? 'A festa está na TV.' : 'Bora jogar de novo?';
        champs.slice(0, 3).forEach(function (c) {
            var card = document.createElement('div');
            card.className = 'quiz-champ';
            var av = document.createElement('div');
            av.className = 'qc-av';
            boardAvatar(av, c);
            var nm = document.createElement('strong');
            nm.textContent = c.name;
            var sub = document.createElement('span');
            sub.textContent = c.points + ' pontos · ' + c.hits + (c.hits === 1 ? ' acerto' : ' acertos');
            card.append(av, nm, sub);
            opts.appendChild(card);
        });
        if (won && navigator.vibrate) navigator.vibrate([120, 60, 120, 60, 240]);
        lastMatch = champs.length ? matchForVideo(q, champs) : null;
        showVideoButton('🎬 Vídeo de quem ganhou');
    }

    // ---------- Vídeo de quem ganhou ----------
    // Fica só na memória deste celular, com as fotos que ele já mostrou. Vale até a próxima partida acabar.
    var lastMatch = null;

    function matchForVideo(q, champs) {
        var photo = function (r) {
            var p = participants[r.id];
            return U.safeDataImage((p && p.photo) || boardPhotos[r.id] || (r.id === player.id && player.photo) || '') || null;
        };
        return {
            campeoes: champs.slice(0, 3).map(function (c) { return { nome: c.name, pontos: c.points, acertos: c.hits, foto: photo(c) }; }),
            podio: q.board.filter(function (r) { return r.points > 0; }).slice(0, 3).map(function (r) { return { nome: r.name, pontos: r.points, lugar: r.place, foto: photo(r) }; }),
            musicas: (q.songs || []).map(function (s) { var p = String(s).split(' — '); return { t: p[0], a: p.slice(1).join(' — ') }; }),
            rodadas: q.total || 10,
            data: new Date().toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' })
        };
    }

    function showVideoButton(label) {
        var b = document.getElementById('qVideoBtn');
        b.hidden = !lastMatch || !window.VideoCampeao;
        b.textContent = label;
    }

    // Tela de entrada: a TV mostra o QR Code até alguém tocar em Iniciar.
    function showQuizWait() {
        clearInterval(quizState.timer);
        quizState.id = null;
        quizState.last = null;
        quizState.hummer = false;
        showTap(0, '');
        document.getElementById('qRound').textContent = 'Esperando a turma';
        document.getElementById('qTimer').textContent = '';
        document.getElementById('qTitle').textContent = '🎵 Você já entrou!';
        document.getElementById('qHint').textContent = 'Quando todos entrarem, toquem em Iniciar na TV. As respostas aparecem aqui.';
        document.getElementById('qOptions').replaceChildren();
        document.getElementById('qResult').hidden = true;
        document.getElementById('qSingBtn').hidden = true;
        renderQuizBoard(null);
        showVideoButton('🎬 Vídeo da última partida');
        document.getElementById('quizCard').hidden = false;
    }

    function startQuizTimer(seconds) {
        var el = document.getElementById('qTimer');
        clearInterval(quizState.timer);
        var tick = function () {
            var left = Math.max(0, Math.ceil(seconds - roundMs() / 1000));
            el.textContent = left + 's';
            el.classList.toggle('urgent', left <= 5);
            if (left <= 0) clearInterval(quizState.timer);
        };
        tick();
        quizState.timer = setInterval(tick, 250);
    }

    // Tempo desde que a música começou na TV, pela hora comum: igual para todos, mesmo que a pergunta
    // chegue atrasada neste celular ou que a tela estivesse bloqueada.
    function roundMs() {
        var q = quizState.last;
        if (q && q.t0 && relogio) return Math.max(1, Math.round(relogio.agora() - q.t0));
        return Date.now() - quizState.seenAt;
    }

    // Diz na hora, logo acima das opções, que o toque foi registrado e o tempo que vai valer.
    function showTap(ms, text) {
        var hint = document.getElementById('qHint');
        hint.classList.toggle('tap', !!text);
        if (!text) return;
        var big = document.createElement('strong');
        big.textContent = '✓ Toque registrado: ' + (ms / 1000).toFixed(2).replace('.', ',') + ' s';
        var line = document.createElement('span');
        line.textContent = text;
        hint.replaceChildren(big, line);
    }

    function answerQuiz(i, ev) {
        var q = quizState.last;
        if (!q || q.phase !== 'playing' || quizState.answered || !player.id) return;
        var ms = roundMs();
        // Celular ocupado atende o toque depois: desconta essa espera.
        var late = ev && ev.timeStamp > 0 ? performance.now() - ev.timeStamp : 0;
        if (late > 0 && late < 5000) ms = Math.max(1, Math.round(ms - late));
        if (q.t0 && ms > (Number(q.seconds) || 25) * 1000) { showToast('O tempo desta música acabou', 'error'); return; }
        quizState.answered = true;
        quizState.choice = i;
        document.querySelectorAll('#qOptions .quiz-btn').forEach(function (b, k) {
            b.disabled = true;
            b.classList.toggle('picked', k === i);
        });
        if (navigator.vibrate) navigator.vibrate(30);
        showTap(ms, 'Enviando para a TV...');
        var still = function () { return quizState.id === q.id && quizState.last && quizState.last.phase === 'playing'; };
        var slow = setTimeout(function () {
            if (still() && !quizState.arrived) showTap(ms, 'A internet está lenta, mas vale a hora em que você tocou.');
        }, 1500);
        var answer = { choice: i, ms: ms, name: player.name, at: firebase.database.ServerValue.TIMESTAMP };
        if (q.t0) answer.real = true;   // ms contado pela hora comum da sala
        gameRef.child('quizAnswers/' + q.id + '/' + player.id).set(answer).then(function () {
            clearTimeout(slow);
            if (quizState.id !== q.id) return;
            quizState.arrived = true;
            if (still()) showTap(ms, 'Resposta entregue! Espere a revelação na TV.');
        }).catch(function () {
            clearTimeout(slow);
            quizState.answered = false;
            if (quizState.id === q.id) { showTap(0, ''); document.getElementById('qHint').textContent = 'Toque de novo na resposta.'; }
            showToast('A resposta não foi enviada', 'error');
            document.querySelectorAll('#qOptions .quiz-btn').forEach(function (b) { b.disabled = false; b.classList.remove('picked'); });
        });
    }

    function showQuizReveal(q) {
        clearInterval(quizState.timer);
        if (relogio) relogio.medir(2);
        document.getElementById('qTimer').textContent = '';
        document.querySelectorAll('#qOptions .quiz-btn').forEach(function (b, k) {
            b.disabled = true;
            b.classList.toggle('right', k === q.correct);
            b.classList.toggle('wrong', k !== q.correct);
        });
        var mine = (q.winners || []).filter(function (w) { return w.id === player.id; })[0];
        if (quizState.hummer) mine = q.hummerPts ? { pts: q.hummerPts } : null;
        var result = document.getElementById('qResult');
        result.hidden = false;
        result.className = 'quiz-result ' + (mine ? 'ok' : 'miss');
        result.replaceChildren();
        var big = document.createElement('strong');
        big.textContent = quizState.hummer
            ? (mine ? 'Cantarolou bem! +' + mine.pts + ' pontos' : 'Ninguém acertou dessa vez')
            : (mine ? 'Acertou! +' + mine.pts + ' pontos'
                : !quizState.answered ? 'Tempo esgotado'
                : quizState.choice === q.correct && !quizState.arrived ? 'Você acertou, mas a internet não entregou a tempo'
                : 'Não foi dessa vez');
        var line = document.createElement('span');
        line.textContent = (q.title || '') + ' — ' + (q.artist || '');
        result.append(big, line);
        if (mine && q.variant === 'quiz') {
            var at = (q.winners || []).findIndex(function (w) { return w.id === player.id; }) + 1;
            var fast = document.createElement('span');
            fast.className = 'quiz-fast';
            fast.textContent = at === 1 ? '⚡ A resposta mais rápida!' : '⚡ ' + at + 'ª resposta mais rápida';
            result.appendChild(fast);
        }
        document.getElementById('qTitle').textContent = mine ? '🎉 Mandou bem!' : '🎵 Era essa!';
        document.getElementById('qHint').textContent = 'A próxima música começa em instantes.';
        document.getElementById('qSingBtn').hidden = !q.title || player.inQueue;
        if (mine && navigator.vibrate) navigator.vibrate([60, 40, 60]);
    }

    async function singQuizSong() {
        var q = quizState.last;
        if (!q || !q.title) return;
        if (player.inQueue) {
            showToast('Você já está na fila', 'error');
            return;
        }
        var btn = document.getElementById('qSingBtn');
        btn.disabled = true;
        btn.textContent = 'Procurando o karaokê...';
        try {
            var params = new URLSearchParams({
                part: 'snippet', maxResults: '1', q: q.title + ' ' + q.artist + ' karaoke',
                type: 'video', videoEmbeddable: 'true', regionCode: 'BR', key: CFG.youtubeApiKey
            });
            var res = await fetch('https://www.googleapis.com/youtube/v3/search?' + params.toString());
            var data = await res.json();
            var item = res.ok && data.items && data.items[0];
            if (!item || !item.id || !item.id.videoId) throw new Error('sem resultado');
            selectMusic(item.id.videoId, U.decodeHtml(item.snippet.title || q.title));
            btn.hidden = true;
        } catch (e) {
            showToast('Não achei o karaokê dessa. Procure em Quero cantar.', 'error');
        }
        btn.disabled = false;
        btn.textContent = '🎤 Quero cantar essa!';
    }

    function renderScores(scores) {
        var list = document.getElementById('scoreboard');
        var rows = U.scoreRows(scores);
        list.replaceChildren();
        if (!rows.length) {
            list.appendChild(emptyBlock('⭐', 'Sem pontuações'));
            return;
        }
        var medals = ['🥇', '🥈', '🥉'];
        rows.forEach(function (row, index) {
            var item = document.createElement('div');
            item.className = 'score-item';
            if (index < 3) {
                var medal = document.createElement('span');
                medal.className = 'medal';
                medal.textContent = medals[index];
                item.appendChild(medal);
            } else {
                var rank = document.createElement('div');
                rank.className = 'rank';
                rank.textContent = String(index + 1);
                item.appendChild(rank);
            }
            var name = document.createElement('div');
            name.className = 'name';
            name.textContent = row.name;
            var pts = document.createElement('div');
            pts.className = 'pts';
            pts.textContent = row.points + ' pts';
            if (row.songs > 1) name.textContent = row.name + ' (' + row.songs + ' músicas)';
            item.append(name, pts);
            list.appendChild(item);
        });
    }

    function emptyBlock(icon, text) {
        var wrap = document.createElement('div');
        wrap.className = 'empty-list';
        var i = document.createElement('div');
        i.className = 'icon';
        i.textContent = icon;
        var p = document.createElement('p');
        p.textContent = text;
        wrap.append(i, p);
        return wrap;
    }

    function showToast(message, type) {
        var toast = document.getElementById('toast');
        toast.textContent = message;
        toast.className = 'toast ' + (type || '') + ' show';
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { toast.classList.remove('show'); }, 2600);
    }
})();
