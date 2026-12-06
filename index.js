(function () {
  "use strict";

  var metro = vendetta.metro;
  var storage = vendetta.plugin.storage;
  var showToast = vendetta.ui.toasts.showToast;

  var VERSAO = "0.1";
  var NOME = "Faxina";
  var ATRASO_PADRAO = 800;
  var ATRASO_MINIMO = 400;
  var ATRASO_MAXIMO = 8000;
  var MAX_FALHAS_SEGUIDAS = 5;
  var MAX_RETENTATIVAS_429 = 8;
  var MAX_LINHAS_LOG = 400;

  var estado = {
    rodando: false,
    parar: false,
    simulou: false,
    atraso: ATRASO_PADRAO,
    falhasSeguidas: 0,
    progresso: "Pronto.",
    linhas: [],
    resumo: [],
    totalMinhas: 0,
    atualizar: null,
  };
  var meuId = null;

  function curto(t, max) {
    t = String(t);
    return t.length > max ? t.slice(0, max) + "..." : t;
  }

  function atualizar() {
    try {
      if (estado.atualizar) estado.atualizar();
    } catch (e) {}
  }

  function log(texto) {
    var d = new Date();
    var h =
      ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2) + ":" + ("0" + d.getSeconds()).slice(-2);
    estado.linhas.push(h + " " + texto);
    if (estado.linhas.length > MAX_LINHAS_LOG) estado.linhas.shift();
    atualizar();
  }

  function copiarLogs() {
    try {
      metro.common.clipboard.setString([NOME + " v" + VERSAO].concat(estado.linhas).join("\n"));
      showToast("Logs copiados.");
    } catch (e) {
      showToast("Erro ao copiar: " + curto(String(e), 120));
    }
  }

  function loja(nome) {
    try {
      return metro.findByStoreName(nome);
    } catch (e) {
      return null;
    }
  }

  function achar() {
    try {
      return metro.findByProps.apply(metro, arguments);
    } catch (e) {
      return null;
    }
  }

  function esperar(ms) {
    return new Promise(function (r) {
      setTimeout(r, ms);
    });
  }

  function descreverErro(e) {
    var corpo = "";
    try {
      corpo = e && e.body ? JSON.stringify(e.body) : "";
    } catch (x) {}
    return "status " + (e && e.status) + (corpo ? " " + curto(corpo, 120) : e && !e.status ? " " + curto(String(e), 120) : "");
  }

  // ---------- whitelist ----------
  function protegidos() {
    if (!storage.protegidos) storage.protegidos = {};
    return storage.protegidos;
  }

  function estaProtegido(id) {
    return !!protegidos()[id];
  }

  function definirProtecao(id, valor) {
    var atual = protegidos();
    var novo = {};
    Object.keys(atual).forEach(function (k) {
      novo[k] = atual[k];
    });
    if (valor) novo[id] = true;
    else delete novo[id];
    storage.protegidos = novo;
  }

  // ---------- leitura de DMs ----------
  function listarDMs() {
    var cs = loja("ChannelStore");
    var us = loja("UserStore");
    var canais = null;
    if (cs && cs.getMutablePrivateChannels) canais = cs.getMutablePrivateChannels();
    else if (cs && cs.getSortedPrivateChannels) canais = cs.getSortedPrivateChannels();
    var lista = Array.isArray(canais)
      ? canais
      : Object.keys(canais || {}).map(function (k) {
          return canais[k];
        });
    return lista
      .filter(function (c) {
        return c && c.type === 1;
      })
      .map(function (c) {
        var nome = c.id;
        try {
          var u = us.getUser(c.recipients && c.recipients[0]);
          if (u) nome = u.globalName || u.username || nome;
        } catch (e) {}
        return { id: c.id, nome: nome };
      });
  }

  // ---------- chamadas com controle de limite (429) ----------
  function comRetentativa(fazer) {
    var tentativa = 0;
    function tentar() {
      return fazer().then(null, function (e) {
        if (e && e.status === 429 && tentativa < MAX_RETENTATIVAS_429) {
          tentativa++;
          var espera = e.body && e.body.retry_after ? e.body.retry_after * 1000 : 5000;
          espera = Math.max(espera, 1000) + 500 * tentativa;
          estado.atraso = Math.min(Math.round(estado.atraso * 1.5), ATRASO_MAXIMO);
          log("Limite do Discord (429). Esperando " + Math.round(espera / 1000) + "s. Novo atraso: " + estado.atraso + " ms");
          return esperar(espera).then(tentar);
        }
        throw e;
      });
    }
    return tentar();
  }

  function ehMinhaApagavel(m) {
    return !!(m && m.author && m.author.id === meuId && (m.type === 0 || m.type === 19));
  }

  function pausa() {
    return esperar(estado.atraso + Math.floor(Math.random() * 300));
  }

  function apagarUma(api, canalId, m, cont) {
    if (estado.parar) return Promise.resolve();
    return comRetentativa(function () {
      return api.del({ url: "/channels/" + canalId + "/messages/" + m.id });
    }).then(
      function () {
        cont.apagadas++;
        estado.falhasSeguidas = 0;
        return pausa();
      },
      function (e) {
        if (e && e.status === 404) {
          estado.falhasSeguidas = 0;
          return pausa();
        }
        cont.falhas++;
        estado.falhasSeguidas++;
        log("Falha ao apagar: " + descreverErro(e));
        if (estado.falhasSeguidas >= MAX_FALHAS_SEGUIDAS) {
          estado.parar = true;
          log("Muitas falhas seguidas. Processo interrompido por seguranca.");
        }
        return pausa();
      }
    );
  }

  // varre o historico inteiro de um canal, pagina por pagina
  function varrer(api, canal, apagar, cont) {
    function pagina(antes) {
      if (estado.parar) return Promise.resolve();
      var query = { limit: 100 };
      if (antes) query.before = antes;
      return comRetentativa(function () {
        return api.get({ url: "/channels/" + canal.id + "/messages", query: query });
      }).then(function (resp) {
        var msgs = Array.isArray(resp && resp.body) ? resp.body : [];
        if (!msgs.length) return;
        var minhas = msgs.filter(ehMinhaApagavel);
        cont.total += msgs.length;
        cont.minhas += minhas.length;
        var ultimo = msgs[msgs.length - 1].id;
        var seq = Promise.resolve();
        if (apagar) {
          minhas.forEach(function (m) {
            seq = seq.then(function () {
              return apagarUma(api, canal.id, m, cont);
            });
          });
        }
        return seq.then(function () {
          if (msgs.length < 100 || estado.parar) return;
          return esperar(estado.atraso).then(function () {
            return pagina(ultimo);
          });
        });
      });
    }
    return pagina(null);
  }

  function executar(apagar) {
    if (estado.rodando) return Promise.resolve();
    var api = achar("getAPIBaseURL", "get");
    var us = loja("UserStore");
    var eu = us && us.getCurrentUser && us.getCurrentUser();
    if (!api || !api.del || !eu) {
      log("Nao foi possivel iniciar (API ou usuario nao achados).");
      return Promise.resolve();
    }
    if (apagar && !estado.simulou) {
      log("Rode a simulacao antes de apagar.");
      return Promise.resolve();
    }
    meuId = eu.id;
    var todos = listarDMs();
    var alvos = todos.filter(function (c) {
      return !estaProtegido(c.id);
    });
    estado.rodando = true;
    estado.parar = false;
    estado.falhasSeguidas = 0;
    var tot = { total: 0, minhas: 0, apagadas: 0, falhas: 0 };
    if (!apagar) {
      estado.resumo = [];
      estado.totalMinhas = 0;
    }
    log((apagar ? "APAGAR" : "SIMULACAO") + ": " + alvos.length + " DMs, " + (todos.length - alvos.length) + " protegidas");

    var i = 0;
    function proximo() {
      if (estado.parar || i >= alvos.length) return Promise.resolve();
      var c = alvos[i++];
      estado.progresso = (apagar ? "Apagando " : "Contando ") + i + "/" + alvos.length;
      atualizar();
      var cont = { total: 0, minhas: 0, apagadas: 0, falhas: 0 };
      return varrer(api, c, apagar, cont)
        .then(null, function (e) {
          log("DM " + i + ": erro " + descreverErro(e));
        })
        .then(function () {
          tot.total += cont.total;
          tot.minhas += cont.minhas;
          tot.apagadas += cont.apagadas;
          tot.falhas += cont.falhas;
          if (!apagar) estado.resumo.push({ nome: c.nome, minhas: cont.minhas });
          log(
            "DM " + i + ": " + cont.total + " lidas, " + cont.minhas + " minhas" +
              (apagar ? ", " + cont.apagadas + " apagadas, " + cont.falhas + " falhas" : "")
          );
        })
        .then(proximo);
    }

    return proximo().then(function () {
      var interrompido = estado.parar;
      estado.rodando = false;
      if (apagar) {
        estado.simulou = false;
        estado.progresso = (interrompido ? "Interrompido. " : "Concluido. ") + tot.apagadas + " apagadas, " + tot.falhas + " falhas.";
      } else if (!interrompido) {
        estado.simulou = true;
        estado.totalMinhas = tot.minhas;
        var min = Math.ceil((tot.minhas * (estado.atraso + 150)) / 60000);
        estado.progresso = "Simulacao concluida: " + tot.minhas + " mensagens suas em " + alvos.length + " DMs. Estimativa: cerca de " + min + " min.";
      } else {
        estado.progresso = "Simulacao interrompida.";
      }
      log(estado.progresso);
      atualizar();
    });
  }

  // ---------- tela do plugin ----------
  function Painel() {
    var React = metro.common.React;
    var RN = metro.common.ReactNative;
    var h = React.createElement;
    var tick = React.useState(0);
    var texto = React.useState("");
    estado.atualizar = function () {
      tick[1](function (v) {
        return v + 1;
      });
    };
    React.useEffect(function () {
      return function () {
        estado.atualizar = null;
      };
    }, []);

    var dms = listarDMs();
    var COR_TEXTO = "#ffffff";
    var COR_SUAVE = "#b5bac1";

    function botao(chave, titulo, cor, aoPressionar, desativado) {
      return h(
        RN.TouchableOpacity,
        {
          key: chave,
          disabled: !!desativado,
          onPress: aoPressionar,
          style: { backgroundColor: desativado ? "#4e5058" : cor, padding: 12, borderRadius: 8, marginVertical: 5 },
        },
        h(RN.Text, { style: { color: COR_TEXTO, textAlign: "center", fontWeight: "600" } }, titulo)
      );
    }

    function titulo(chave, t) {
      return h(RN.Text, { key: chave, style: { color: COR_TEXTO, fontSize: 17, fontWeight: "700", marginTop: 16, marginBottom: 6 } }, t);
    }

    var podeApagar = texto[0] === "APAGAR" && estado.simulou && !estado.rodando;
    var filhos = [];

    filhos.push(h(RN.Text, { key: "h", style: { color: COR_TEXTO, fontSize: 20, fontWeight: "700" } }, NOME + " v" + VERSAO));
    filhos.push(h(RN.Text, { key: "d", style: { color: COR_SUAVE, marginTop: 4 } }, "Apaga somente as suas mensagens nas DMs de uma pessoa. Servidores e grupos nao sao tocados. Mantenha o app aberto e a tela ligada."));
    filhos.push(h(RN.Text, { key: "p", style: { color: COR_TEXTO, marginTop: 12 } }, estado.progresso));

    filhos.push(titulo("t1", "1. Simular"));
    filhos.push(botao("sim", estado.rodando ? "Rodando..." : "Simular (so conta, nao apaga)", "#3b82f6", function () { executar(false); }, estado.rodando));
    if (estado.resumo.length) {
      var linhasResumo = estado.resumo
        .filter(function (r) { return r.minhas > 0; })
        .map(function (r, idx) {
          return h(RN.Text, { key: "r" + idx, style: { color: COR_SUAVE } }, r.nome + ": " + r.minhas);
        });
      filhos.push(h(RN.View, { key: "res", style: { marginTop: 6 } }, linhasResumo));
    }

    filhos.push(titulo("t2", "2. Apagar"));
    filhos.push(h(RN.Text, { key: "ap1", style: { color: COR_SUAVE } }, "Nao tem como desfazer. Digite APAGAR para liberar o botao (depois de simular)."));
    filhos.push(
      h(RN.TextInput, {
        key: "in",
        value: texto[0],
        onChangeText: texto[1],
        placeholder: "Digite APAGAR",
        placeholderTextColor: "#80848e",
        autoCorrect: false,
        autoCapitalize: "characters",
        style: { color: COR_TEXTO, borderColor: "#4e5058", borderWidth: 1, borderRadius: 8, padding: 10, marginTop: 8 },
      })
    );
    filhos.push(botao("apg", "Apagar minhas mensagens das DMs", "#ed4245", function () { executar(true); }, !podeApagar));
    if (estado.rodando) filhos.push(botao("par", "Parar", "#f59e0b", function () { estado.parar = true; log("Parada pedida."); }, false));

    filhos.push(titulo("t3", "Ritmo"));
    filhos.push(h(RN.Text, { key: "rt", style: { color: COR_SUAVE } }, "Pausa entre apagamentos: " + estado.atraso + " ms (sobe sozinha se o Discord limitar)."));
    filhos.push(
      h(RN.View, { key: "rb", style: { flexDirection: "row" } }, [
        h(RN.View, { key: "a", style: { flex: 1, marginRight: 6 } }, botao("m", "Mais rapido (-200)", "#4e5058", function () { estado.atraso = Math.max(ATRASO_MINIMO, estado.atraso - 200); atualizar(); }, false)),
        h(RN.View, { key: "b", style: { flex: 1, marginLeft: 6 } }, botao("l", "Mais lento (+200)", "#4e5058", function () { estado.atraso = Math.min(ATRASO_MAXIMO, estado.atraso + 200); atualizar(); }, false)),
      ])
    );

    filhos.push(titulo("t4", "Whitelist (DMs protegidas)"));
    filhos.push(h(RN.Text, { key: "w0", style: { color: COR_SUAVE, marginBottom: 6 } }, "Ligado = nada e feito nessa DM."));
    dms.forEach(function (c) {
      filhos.push(
        h(RN.View, { key: "w" + c.id, style: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 4 } }, [
          h(RN.Text, { key: "n", style: { color: COR_TEXTO, flex: 1, marginRight: 8 } }, c.nome),
          h(RN.Switch, {
            key: "s",
            value: estaProtegido(c.id),
            onValueChange: function (v) {
              definirProtecao(c.id, v);
              atualizar();
            },
          }),
        ])
      );
    });

    filhos.push(titulo("t5", "Logs"));
    filhos.push(botao("cp", "Copiar logs", "#4e5058", copiarLogs, false));
    estado.linhas.slice(-10).forEach(function (l, idx) {
      filhos.push(h(RN.Text, { key: "l" + idx, style: { color: COR_SUAVE, fontSize: 12 } }, l));
    });

    return h(RN.ScrollView, { style: { backgroundColor: "#1e1f22" }, contentContainerStyle: { padding: 14 } }, filhos);
  }

  return {
    onLoad: function () {
      protegidos();
    },
    onUnload: function () {
      estado.parar = true;
    },
    settings: Painel,
    _core: { estado: estado, executar: executar, listarDMs: listarDMs, definirProtecao: definirProtecao },
  };
})();
