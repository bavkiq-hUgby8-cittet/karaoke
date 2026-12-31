/**
 * Guarda da noite do Karaokê: usado pela TV e pelo celular de quem está ganhando.
 * O cofre fica no próprio aparelho. No caminho entre a TV e o celular, tudo vai cifrado:
 * a chave nasce nos dois aparelhos a cada pedido e nunca passa pelo banco.
 */
window.KaraokeCofre = (function () {
    'use strict';

    /** Um cofre por sala. Se o aparelho não deixar guardar (aba anônima), vale só enquanto a página estiver aberta. */
    function abrir(nome) {
        const banco = new Promise((ok) => {
            try {
                const p = indexedDB.open(nome, 1);
                p.onupgradeneeded = () => p.result.createObjectStore('x');
                p.onsuccess = () => ok(p.result);
                p.onerror = p.onblocked = () => ok(null);
            } catch (e) { ok(null); }
        });
        const fazer = (modo, f) => banco.then((b) => b && new Promise((ok) => {
            try {
                const t = b.transaction('x', modo), r = f(t.objectStore('x'));
                t.oncomplete = () => ok(r && r.result);
                t.onerror = t.onabort = () => ok(null);
            } catch (e) { ok(null); }
        }));
        return {
            tudo: async () => { const [k, v] = [await fazer('readonly', (x) => x.getAllKeys()), await fazer('readonly', (x) => x.getAll())]; return (k || []).map((c, i) => [c, (v || [])[i]]); },
            por: (k, v) => fazer('readwrite', (x) => x.put(v, k)),
            tirar: (ks) => fazer('readwrite', (x) => { [].concat(ks).forEach((k) => x.delete(k)); }),
            limpar: () => fazer('readwrite', (x) => { x.clear(); })
        };
    }

    const texto = (b) => { const u = new Uint8Array(b); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return btoa(s); };
    const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    const CURVA = { name: 'ECDH', namedCurve: 'P-256' };
    /** Metade da chave: a parte pública vai no pedido, a outra não sai do aparelho. */
    async function par() {
        const k = await crypto.subtle.generateKey(CURVA, false, ['deriveKey']);
        return { minha: k.privateKey, pub: texto(await crypto.subtle.exportKey('raw', k.publicKey)) };
    }
    async function juntar(minha, pub) {
        const outra = await crypto.subtle.importKey('raw', bytes(pub), CURVA, false, []);
        return crypto.subtle.deriveKey({ name: 'ECDH', public: outra }, minha, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    }
    async function fechar(chave, coisa) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const c = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, chave, new TextEncoder().encode(JSON.stringify(coisa)));
        return texto(iv) + '.' + texto(c);
    }
    async function ler(chave, s) {
        const [iv, c] = String(s).split('.');
        return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv) }, chave, bytes(c))));
    }
    return { abrir, par, juntar, fechar, ler, serve: () => !!(window.crypto && crypto.subtle && window.TextEncoder) };
})();
