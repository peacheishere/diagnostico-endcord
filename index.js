(function () {
  "use strict";

  var metro = vendetta.metro;
  var showToast = vendetta.ui.toasts.showToast;
  var linhas = ["RELATORIO DISCORD v1 (somente leitura)"];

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

  function modulo() {
    try {
      return metro.findByProps.apply(metro, arguments);
    } catch (e) {
      return null;
    }
  }

  function contar(obj) {
    if (!obj) return 0;
    if (Array.isArray(obj)) return obj.length;
    return Object.keys(obj).length;
  }

  function seguro(nome, fn) {
    try {
      fn();
    } catch (e) {
      linhas.push(nome + ": erro -> " + curto(String(e), 150));
    }
  }

  function executar() {
    var meuId = null;

    seguro("UserStore", function () {
      var us = loja("UserStore");
      var eu = us && us.getCurrentUser && us.getCurrentUser();
      meuId = eu && eu.id;
      linhas.push("UserStore: " + (us ? "ok" : "NAO ACHADO") + " | usuario atual: " + (meuId ? "ok" : "nao"));
    });

    seguro("Canais privados", function () {
      var cs = loja("ChannelStore");
      var canais = null;
      if (cs && cs.getMutablePrivateChannels) canais = cs.getMutablePrivateChannels();
      else if (cs && cs.getSortedPrivateChannels) canais = cs.getSortedPrivateChannels();
      var lista = Array.isArray(canais) ? canais : Object.keys(canais || {}).map(function (k) { return canais[k]; });
      var dms = lista.filter(function (c) { return c && c.type === 1; }).length;
      var grupos = lista.filter(function (c) { return c && c.type === 3; }).length;
      linhas.push("ChannelStore: " + (cs ? "ok" : "NAO ACHADO") + " | DMs (1:1): " + dms + " | grupos: " + grupos);
    });

    seguro("Servidores", function () {
      var gs = loja("GuildStore");
      var guilds = gs && gs.getGuilds ? gs.getGuilds() : null;
      var lista = Object.keys(guilds || {}).map(function (k) { return guilds[k]; });
      var donos = lista.filter(function (g) { return g && meuId && g.ownerId === meuId; }).length;
      linhas.push("GuildStore: " + (gs ? "ok" : "NAO ACHADO") + " | servidores: " + lista.length + " | onde sou dono: " + donos);
    });

    seguro("Amigos", function () {
      var rs = loja("RelationshipStore");
      var ids = rs && rs.getFriendIDs ? rs.getFriendIDs() : null;
      linhas.push("RelationshipStore: " + (rs ? "ok" : "NAO ACHADO") + " | amigos: " + contar(ids));
    });

    // Funções de ação: só confere se existem e quantos argumentos aceitam. NADA é executado.
    var candidatos = [
      ["sair de servidor", ["leaveGuild"]],
      ["remover amizade", ["removeRelationship", "removeFriend", "unfriend"]],
      ["fechar DM", ["closePrivateChannel"]],
      ["sair de grupo", ["closePrivateChannel", "leaveGroup"]],
      ["apagar mensagem", ["deleteMessage"]],
      ["buscar mensagens", ["fetchMessages"]],
    ];
    candidatos.forEach(function (c) {
      var achados = [];
      c[1].forEach(function (nome) {
        var m = modulo(nome);
        if (m && typeof m[nome] === "function") achados.push(nome + "(" + m[nome].length + " args)");
      });
      linhas.push("FUNCAO " + c[0] + ": " + (achados.length ? achados.join(", ") : "NAO ACHADA"));
    });

    seguro("API REST", function () {
      var api = modulo("getAPIBaseURL", "get");
      linhas.push("API REST: " + (api ? "ok (get" + (api.del ? ", del" : "") + (api.post ? ", post" : "") + ")" : "NAO ACHADA"));
    });

    copiar();
  }

  return {
    onLoad: function () {
      executar();
    },
    onUnload: function () {},
  };
})();
