(function () {
  "use strict";

  var metro = vendetta.metro;
  var showToast = vendetta.ui.toasts.showToast;
  var TEXTO_TESTE = "teste-apagar-123";
  var linhas = ["RELATORIO DISCORD v3 (apaga UMA mensagem de teste)"];

  function curto(t, max) {
    t = String(t);
    return t.length > max ? t.slice(0, max) + "..." : t;
  }

  function copiar() {
    try {
      metro.common.clipboard.setString(linhas.join("\n"));
      showToast("Relatório copiado. Cole no chat.");
    } catch (e) {
      showToast("Erro ao copiar: " + curto(String(e), 150));
    }
  }

  function loja(nome) {
    try {
      return metro.findByStoreName(nome);
    } catch (e) {
      return null;
    }
  }

  function esperar(ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
  }

  function resumo(resp) {
    return "status " + (resp && resp.status) + " | ok " + (resp && resp.ok) + " | retryAfter " + (resp && resp.retryAfter);
  }

  function executar() {
    var api = null;
    try {
      api = metro.findByProps("getAPIBaseURL", "get");
    } catch (e) {}
    if (!api || !api.del) {
      linhas.push("API REST (get/del) nao achada");
      copiar();
      return;
    }

    var us = loja("UserStore");
    var meuId = us && us.getCurrentUser && us.getCurrentUser().id;
    var cs = loja("ChannelStore");
    var canais = null;
    if (cs && cs.getMutablePrivateChannels) canais = cs.getMutablePrivateChannels();
    else if (cs && cs.getSortedPrivateChannels) canais = cs.getSortedPrivateChannels();
    var lista = Array.isArray(canais) ? canais : Object.keys(canais || {}).map(function (k) { return canais[k]; });
    var dms = lista.filter(function (c) { return c && c.type === 1; });
    linhas.push("DMs a varrer: " + dms.length + " | meu id: " + (meuId ? "ok" : "nao"));

    var achou = false;
    var i = 0;

    function proximo() {
      if (achou || i >= dms.length) {
        if (!achou) linhas.push("RESULTADO: mensagem de teste NAO encontrada, nada foi apagado");
        copiar();
        return;
      }
      var c = dms[i++];
      api.get({ url: "/channels/" + c.id + "/messages", query: { limit: 100 } }).then(function (resp) {
        var msgs = Array.isArray(resp && resp.body) ? resp.body : [];
        var alvo = null;
        for (var k = 0; k < msgs.length; k++) {
          var m = msgs[k];
          if (m && m.author && m.author.id === meuId && m.content === TEXTO_TESTE) {
            alvo = m;
            break;
          }
        }
        if (!alvo) return esperar(500).then(proximo);
        achou = true;
        linhas.push("Mensagem de teste achada na DM " + i + " de " + dms.length);
        return api.del({ url: "/channels/" + c.id + "/messages/" + alvo.id }).then(function (r) {
          linhas.push("APAGAR: " + resumo(r));
          return esperar(1500);
        }, function (e) {
          linhas.push("APAGAR falhou -> " + curto(JSON.stringify(e) || String(e), 250));
        }).then(function () {
          // confere se sumiu
          return api.get({ url: "/channels/" + c.id + "/messages", query: { limit: 100 } }).then(function (r2) {
            var msgs2 = Array.isArray(r2 && r2.body) ? r2.body : [];
            var ainda = msgs2.some(function (m) { return m && m.id === alvo.id; });
            linhas.push("CONFERENCIA: mensagem " + (ainda ? "AINDA EXISTE" : "sumiu"));
          });
        }).then(proximo);
      }, function (e) {
        linhas.push("busca falhou na DM " + i + " -> " + curto(JSON.stringify(e) || String(e), 150));
        return esperar(500).then(proximo);
      });
    }

    proximo();
  }

  return {
    onLoad: function () {
      executar();
    },
    onUnload: function () {},
  };
})();
