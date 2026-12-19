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
    var voting = { id: null, selected: 0, voted: false };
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
    var quizState = { id: null, answered: false, choice: -1, seenAt: 0, timer: null, last: null };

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
        document.getElementById('photoCaptureBtn').addEventListener('click', openPhotoModal);
        document.getElementById('closePhotoBtn').addEventListener('click', closePhotoModal);
        document.getElementById('discardPhotoBtn').addEventListener('click', closePhotoModal);
        document.getElementById('captureBtn').addEventListener('click', capturePhoto);
        document.getElementById('sendPhotoBtn').addEventListener('click', sendPhoto);
        document.getElementById('voteBtn').addEventListener('click', submitVote);
        document.getElementById('downloadBtn').addEventListener('click', downloadCard);
        document.getElementById('closeShareBtn').addEventListener('click', closeShareCard);

        document.querySelectorAll('.emoji-btn').forEach(function (btn) {
            btn.addEventListener('click', function () { sendEmoji(btn.getAttribute('data-emoji')); });
        });
        document.querySelectorAll('.phrase-btn').forEach(function (btn) {
            btn.addEventListener('click', function () { sendPhrase(btn.getAttribute('data-phrase')); });
        });
        document.querySelectorAll('.vote-star').forEach(function (btn) {
            btn.addEventListener('click', function () { selectStar(Number(btn.getAttribute('data-value'))); });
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
        });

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
        gameRef.child('quiz').on('value', function (snap) { handleQuiz(snap.val()); }, onErr);
        document.getElementById('qSingBtn').addEventListener('click', singQuizSong);
        document.getElementById('dVoteA').addEventListener('click', function () { voteDuel('a'); });
        document.getElementById('dVoteB').addEventListener('click', function () { voteDuel('b'); });
        var ref = gameRef.child('participants/' + player.id);
        ref.set({ name: player.name, photo: player.photo || null, timestamp: firebase.database.ServerValue.TIMESTAMP });
        ref.onDisconnect().remove();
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
        var data = grabFrame(video, 240, 0.72);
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
        renderQueue(queue);
        renderCurrentSinger(queue);
        checkMyPosition(queue);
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
            name.textContent = (item.name || 'Sem nome') + (mine ? ' (você)' : '');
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
        label.textContent = 'No palco';
        var name = document.createElement('div');
        name.className = 'name';
        name.textContent = first.name || 'Sem nome';
        var song = document.createElement('div');
        song.className = 'song';
        song.textContent = U.decodeHtml(first.song || '');
        card.append(label, name, song);
        box.replaceChildren(card);
        var mine = U.playerKey(first) === player.id;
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
        if (myIndex === 0) {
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

    function handleVoting(data) {
        var card = document.getElementById('votingCard');
        var interaction = document.getElementById('interactionSection');
        if (!data || !data.active) {
            card.hidden = true;
            resetVoting();
            clearInterval(voteTimer);
            return;
        }
        interaction.classList.remove('active');
        var singerKey = data.playerId || '';
        if ((singerKey && singerKey === player.id) || data.singerId === player.queueId) {
            card.hidden = true;
            return;
        }
        if (data.singerId !== voting.id) {
            resetVoting();
            voting.id = data.singerId;
            if (navigator.vibrate) navigator.vibrate([160, 70, 160]);
            card.scrollIntoView({ behavior: 'smooth', block: 'center' });
            if (data.startTime) startVoteTimer(data.startTime);
        }
        card.hidden = false;
        document.getElementById('votingFor').textContent = data.singerName || '';
        document.getElementById('votingSong').textContent = U.decodeHtml(data.singerSong || '');
    }

    function startVoteTimer(startTime) {
        var timerEl = document.getElementById('voteTimerBig');
        clearInterval(voteTimer);
        var localStart = Date.now();
        var already = Math.max(0, Math.floor((localStart - startTime) / 1000));
        var update = function () {
            var elapsed = already + Math.floor((Date.now() - localStart) / 1000);
            var remaining = Math.max(0, CFG.voteSeconds - elapsed);
            timerEl.textContent = String(remaining);
            timerEl.classList.toggle('urgent', remaining <= 5 && remaining > 0);
            if (remaining <= 0) clearInterval(voteTimer);
        };
        update();
        voteTimer = setInterval(update, 250);
    }

    function selectStar(value) {
        if (voting.voted || !value) return;
        voting.selected = value;
        document.querySelectorAll('.vote-star').forEach(function (star) {
            star.classList.toggle('active', Number(star.getAttribute('data-value')) <= value);
        });
        var btn = document.getElementById('voteBtn');
        btn.disabled = false;
        var labels = ['', 'Fraco', 'Regular', 'Bom!', 'Ótimo!', 'Incrível!'];
        btn.textContent = 'Votar ' + value + ' ⭐ · ' + labels[value];
        if (navigator.vibrate) navigator.vibrate(20);
    }

    function submitVote() {
        if (!voting.selected || voting.voted || !player.id) return;
        gameRef.child('voting/votes/' + player.id).set(voting.selected).then(function () {
            voting.voted = true;
            var btn = document.getElementById('voteBtn');
            btn.disabled = true;
            btn.textContent = '✓ Voto enviado!';
            btn.classList.add('voted');
            if (navigator.vibrate) navigator.vibrate([80, 40, 80]);
            showToast('Voto enviado!', 'success');
        }).catch(function () {
            showToast('Não foi possível votar', 'error');
        });
    }

    function resetVoting() {
        voting = { id: null, selected: 0, voted: false };
        document.querySelectorAll('.vote-star').forEach(function (star) { star.classList.remove('active'); });
        var btn = document.getElementById('voteBtn');
        btn.disabled = true;
        btn.textContent = 'Toque nas estrelas';
        btn.classList.remove('voted');
        var timer = document.getElementById('voteTimerBig');
        timer.textContent = String(CFG.voteSeconds);
        timer.classList.remove('urgent');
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

    function handleDuel(d) {
        var card = document.getElementById('duelCard');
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
        document.getElementById('dSong').textContent = d.song ? '🎵 ' + d.song.t + ' — ' + d.song.a : '';
        document.getElementById('dSideA').classList.toggle('turn', d.phase === 'singing' && d.turn === 'a');
        document.getElementById('dSideB').classList.toggle('turn', d.phase === 'singing' && d.turn === 'b');
        btns.hidden = true;
        card.classList.toggle('mine', !!me);
        if (d.phase === 'draw') {
            title.textContent = me ? '⚔️ Você foi sorteado!' : '⚔️ Duelo sorteado!';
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
        var alt = !!mode && mode !== 'karaoke';
        quizMode = alt && mode !== 'duel';
        document.body.classList.toggle('quiz-mode', alt);
        if (!quizMode) document.getElementById('quizCard').hidden = true;
        if (mode !== 'duel') document.getElementById('duelCard').hidden = true;
    }

    function handleQuiz(q) {
        var card = document.getElementById('quizCard');
        if (!q || !quizMode) {
            card.hidden = true;
            clearInterval(quizState.timer);
            return;
        }
        card.hidden = false;
        quizState.last = q;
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
                b.addEventListener('click', function () { answerQuiz(i); });
                opts.appendChild(b);
            });
            if (navigator.vibrate) navigator.vibrate(60);
            startQuizTimer(Number(q.seconds) || 25);
        }
        if (q.phase === 'reveal') showQuizReveal(q);
    }

    function startQuizTimer(seconds) {
        var el = document.getElementById('qTimer');
        clearInterval(quizState.timer);
        var tick = function () {
            var left = Math.max(0, Math.ceil(seconds - (Date.now() - quizState.seenAt) / 1000));
            el.textContent = left + 's';
            el.classList.toggle('urgent', left <= 5);
            if (left <= 0) clearInterval(quizState.timer);
        };
        tick();
        quizState.timer = setInterval(tick, 250);
    }

    function answerQuiz(i) {
        var q = quizState.last;
        if (!q || q.phase !== 'playing' || quizState.answered || !player.id) return;
        quizState.answered = true;
        quizState.choice = i;
        var ms = Date.now() - quizState.seenAt;
        document.querySelectorAll('#qOptions .quiz-btn').forEach(function (b, k) {
            b.disabled = true;
            b.classList.toggle('picked', k === i);
        });
        document.getElementById('qHint').textContent = 'Resposta enviada! Espere a revelação na TV.';
        if (navigator.vibrate) navigator.vibrate(30);
        gameRef.child('quizAnswers/' + q.id + '/' + player.id).set({ choice: i, ms: ms, name: player.name }).catch(function () {
            quizState.answered = false;
            showToast('A resposta não foi enviada', 'error');
            document.querySelectorAll('#qOptions .quiz-btn').forEach(function (b) { b.disabled = false; b.classList.remove('picked'); });
        });
    }

    function showQuizReveal(q) {
        clearInterval(quizState.timer);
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
            : (mine ? 'Acertou! +' + mine.pts + ' pontos' : (quizState.answered ? 'Não foi dessa vez' : 'Tempo esgotado'));
        var line = document.createElement('span');
        line.textContent = (q.title || '') + ' — ' + (q.artist || '');
        result.append(big, line);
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
