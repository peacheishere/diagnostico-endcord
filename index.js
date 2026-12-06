(function () {
  "use strict";

  var metro = vendetta.metro;
  var showToast = vendetta.ui.toasts.showToast;
  var linhas = ["RELATORIO DISCORD v2 (somente leitura, so busca mensagens)"];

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

  function executar() {
    var api = null;
    try {
      api = metro.findByProps("getAPIBaseURL", "get");
    } catch (e) {}
    if (!api) {
      linhas.push("API REST nao achada");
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
    var dms = lista.filter(function (c) { return c && c.type === 1; }).slice(0, 3);
    linhas.push("DMs amostradas: " + dms.length + " | meu id: " + (meuId ? "ok" : "nao"));

    var seq = Promise.resolve();
    dms.forEach(function (c, i) {
      seq = seq.then(function () {
        var t0 = Date.now();
        return api.get({ url: "/channels/" + c.id + "/messages", query: { limit: 100 } }).then(function (resp) {
          var corpo = resp && resp.body;
          var msgs = Array.isArray(corpo) ? corpo : [];
          var minhas = msgs.filter(function (m) { return m && m.author && m.author.id === meuId; }).length;
          linhas.push(
            "DM " + (i + 1) + ": resposta com chaves [" + Object.keys(resp || {}).join(",") + "] | status " +
            (resp && resp.status) + " | mensagens na pagina: " + msgs.length + " | minhas: " + minhas +
            " | tempo: " + (Date.now() - t0) + " ms"
          );
        }, function (e) {
          linhas.push("DM " + (i + 1) + ": falhou -> " + curto(JSON.stringify(e) || String(e), 250));
        }).then(function () {
          return esperar(1000);
        });
      });
    });

    seq.then(function () {
      copiar();
    });
  }

  return {
    onLoad: function () {
      executar();
    },
    onUnload: function () {},
  };
})();
