(function () {
  "use strict";

  var metro = vendetta.metro;
  var showToast = vendetta.ui.toasts.showToast;
  var TEXTO_TESTE = "cl";
  var linhas = ["RELATORIO DISCORD v5 (apaga UMA mensagem de teste)"];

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

  function ehTeste(m, meuId) {
    if (!m || !m.author || m.author.id !== meuId) return false;
    var c = String(m.content || "").trim().toLowerCase();
    return c === TEXTO_TESTE || c === TEXTO_TESTE + ".";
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
    var alvos = lista.filter(function (c) { return c && (c.type === 1 || c.type === 3); });
    var dms = alvos.filter(function (c) { return c.type === 1; }).length;
    linhas.push("Canais a varrer: " + alvos.length + " (DMs " + dms + ", grupos " + (alvos.length - dms) + ") | meu id: " + (meuId ? "ok" : "nao"));

    var achou = false;
    var i = 0;
    var maisRecente = 0; // timestamp da minha mensagem mais recente vista
    var canaisComMinhas = 0;

    function fechar() {
      if (!achou) {
        linhas.push("RESULTADO: mensagem de teste NAO encontrada, nada foi apagado");
        linhas.push("Canais varridos com mensagens minhas: " + canaisComMinhas);
        if (maisRecente) {
          linhas.push("Minha mensagem mais recente vista tem " + Math.round((Date.now() - maisRecente) / 60000) + " min");
        } else {
          linhas.push("Nenhuma mensagem minha vista nos canais varridos");
        }
      }
      copiar();
    }

    function proximo() {
      if (achou || i >= alvos.length) {
        fechar();
        return;
      }
      var c = alvos[i++];
      api.get({ url: "/channels/" + c.id + "/messages", query: { limit: 100 } }).then(function (resp) {
        var msgs = Array.isArray(resp && resp.body) ? resp.body : [];
        var alvo = null;
        var teveMinha = false;
        for (var k = 0; k < msgs.length; k++) {
          var m = msgs[k];
          if (m && m.author && m.author.id === meuId) {
            teveMinha = true;
            var t = Date.parse(m.timestamp);
            if (t && t > maisRecente) maisRecente = t;
            if (!alvo && ehTeste(m, meuId)) alvo = m;
          }
        }
        if (teveMinha) canaisComMinhas++;
        if (!alvo) return esperar(500).then(proximo);
        achou = true;
        linhas.push("Mensagem de teste achada no canal " + i + " de " + alvos.length + " (tipo " + c.type + ")");
        return api.del({ url: "/channels/" + c.id + "/messages/" + alvo.id }).then(function (r) {
          linhas.push("APAGAR: " + resumo(r));
          return esperar(1500);
        }, function (e) {
          linhas.push("APAGAR falhou -> " + curto(JSON.stringify(e) || String(e), 250));
        }).then(function () {
          return api.get({ url: "/channels/" + c.id + "/messages", query: { limit: 100 } }).then(function (r2) {
            var msgs2 = Array.isArray(r2 && r2.body) ? r2.body : [];
            var ainda = msgs2.some(function (m) { return m && m.id === alvo.id; });
            linhas.push("CONFERENCIA: mensagem " + (ainda ? "AINDA EXISTE" : "sumiu"));
          });
        }).then(proximo);
      }, function (e) {
        linhas.push("busca falhou no canal " + i + " -> " + curto(JSON.stringify(e) || String(e), 150));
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
