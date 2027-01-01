// Relógio comum da sala: TV e celulares contam o tempo pela hora do servidor.
// Cada aparelho manda a hora ao servidor, vê quanto demorou a ida e a volta e calcula a diferença do próprio relógio.
// Fica com a medida mais rápida, porque nela o erro é menor: no máximo metade da ida e volta.
(function () {
    'use strict';

    var VALE = 10 * 60000;     // depois disso a medida é refeita

    // ref: lugar no banco só deste aparelho; stamp: a marca de hora do servidor; reserva: diferença que o Firebase informa.
    function criar(ref, stamp, reserva) {
        var melhor = null;
        var ultimo = null;
        var ocupado = false;
        var falta = 0;
        var n = 0;
        ref.on('value', function (snap) { ultimo = snap.val(); });

        function guardar(ida, volta, hora) {
            var m = { dif: hora - (ida + volta) / 2, erro: (volta - ida) / 2, em: volta };
            // Tela bloqueada ou relógio acertado no meio da medida: não serve.
            if (!(m.erro >= 0 && m.erro < 5000) || !isFinite(m.dif)) return;
            var mudou = melhor && Math.abs(m.dif - melhor.dif) > m.erro + melhor.erro + 50;   // acertaram o relógio do aparelho
            if (!melhor || mudou || m.erro <= melhor.erro || Math.abs(volta - melhor.em) > VALE) melhor = m;
        }

        function medir(vezes) {
            if (!(vezes > 0)) return;
            if (ocupado) { falta = Math.max(falta, vezes); return; }
            ocupado = true;
            var esta = ++n;
            var ida = Date.now();
            var solta = setTimeout(function () { ocupado = false; }, 8000);
            ref.set({ h: stamp, n: esta }).then(function () {
                clearTimeout(solta);
                var volta = Date.now();
                // A confirmação e a hora chegam quase juntas: espera um pouco e confere se a hora é desta medida.
                setTimeout(function () {
                    ocupado = false;
                    if (ultimo && ultimo.n === esta) guardar(ida, volta, Number(ultimo.h));
                    var mais = Math.max(vezes - 1, falta);
                    falta = 0;
                    if (mais) medir(mais);
                    else ref.onDisconnect().remove();   // não deixa sobra no banco quando o aparelho sai
                }, 250);
            }).catch(function () { clearTimeout(solta); ocupado = false; });
        }

        return {
            medir: medir,
            agora: function () { return Date.now() + (melhor ? melhor.dif : Number(reserva()) || 0); },
            erro: function () { return melhor ? Math.round(melhor.erro) : null; }
        };
    }

    window.KaraokeRelogio = { criar: criar };
})();
