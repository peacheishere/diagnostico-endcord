(function () {
  "use strict";

  var metro = vendetta.metro;
  var storage = vendetta.plugin.storage;
  var showToast = vendetta.ui.toasts.showToast;

  var VERSAO = "0.3";
  var NOME = "ClAll";
  var ATRASO_MIN = 100;
  var ATRASO_MAX = 8000;
  var SUCESSOS_PARA_DESCER = 5;
  var MAX_FALHAS_SEGUIDAS = 5;
  var MAX_RETENTATIVAS_429 = 8;
  var MAX_LINHAS_LOG = 400;

  var estado = {
    rodando: false,
    parar: false,
    simulou: false,
    falhasSeguidas: 0,
    progresso: "Pronto.",
    linhas: [],
    resumo: [],
    atualizar: null,
  };
  var ritmo = { atraso: ATRASO_MIN, sucessos: 0 };
  var meuId = null;

  // ---------- utilidades ----------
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
    var h = ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2) + ":" + ("0" + d.getSeconds()).slice(-2);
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

  function lista(obj) {
    if (!obj) return [];
    if (Array.isArray(obj)) return obj;
    return Object.keys(obj).map(function (k) {
      return obj[k];
    });
  }

  // ---------- configuracao (acoes e whitelist) ----------
  function acoes() {
    if (!storage.acoes) {
      storage.acoes = { mensagens: true, amizades: false, dms: false, grupos: false, servidores: false };
    }
    return storage.acoes;
  }

  function definirAcao(nome, valor) {
    var novo = {};
    var atual = acoes();
    Object.keys(atual).forEach(function (k) {
      novo[k] = atual[k];
    });
    novo[nome] = !!valor;
    storage.acoes = novo;
    estado.simulou = false;
  }

  function protecao() {
    if (!storage.protecao) storage.protecao = { pessoas: {}, grupos: {}, servidores: {} };
    return storage.protecao;
  }

  function protegido(tipo, id) {
    var p = protecao()[tipo];
    return !!(p && p[id]);
  }

  function contarProtegidos(tipo) {
    var p = protecao()[tipo];
    return p ? Object.keys(p).length : 0;
  }

  function definirProtecao(tipo, id, valor) {
    var atual = protecao();
    var novo = { pessoas: {}, grupos: {}, servidores: {} };
    ["pessoas", "grupos", "servidores"].forEach(function (t) {
      Object.keys(atual[t] || {}).forEach(function (k) {
        novo[t][k] = atual[t][k];
      });
    });
    if (valor) novo[tipo][id] = true;
    else delete novo[tipo][id];
    storage.protecao = novo;
    estado.simulou = false;
  }

  // ---------- execucao pendente (para retomar) ----------
  function temPendencia() {
    var e = storage.execucao;
    return !!(e && e.ativa);
  }

  function copiarObjeto(o) {
    var n = {};
    Object.keys(o || {}).forEach(function (k) {
      n[k] = o[k];
    });
    return n;
  }

  function iniciarExecucao(cfg) {
    storage.execucao = { ativa: true, acoes: copiarObjeto(cfg), dmsConcluidas: {}, inicio: Date.now() };
  }

  function limparExecucao() {
    storage.execucao = null;
  }

  function marcarDMConcluida(id) {
    var e = storage.execucao;
    if (!e || !e.ativa) return;
    var feitas = copiarObjeto(e.dmsConcluidas);
    feitas[id] = true;
    storage.execucao = { ativa: true, acoes: e.acoes, dmsConcluidas: feitas, inicio: e.inicio };
  }

  // ---------- leitura do Discord ----------
  function meuIdAtual() {
    var us = loja("UserStore");
    var eu = us && us.getCurrentUser && us.getCurrentUser();
    return eu && eu.id;
  }

  function nomeUsuario(id) {
    try {
      var u = loja("UserStore").getUser(id);
      if (u) return u.globalName || u.username || String(id);
    } catch (e) {}
    return String(id);
  }

  function canaisPrivados() {
    var cs = loja("ChannelStore");
    var canais = null;
    if (cs && cs.getMutablePrivateChannels) canais = cs.getMutablePrivateChannels();
    else if (cs && cs.getSortedPrivateChannels) canais = cs.getSortedPrivateChannels();
    return lista(canais).filter(Boolean);
  }

  function listarDMs() {
    return canaisPrivados()
      .filter(function (c) {
        return c.type === 1;
      })
      .map(function (c) {
        var uid = c.recipients && c.recipients[0];
        return { id: c.id, chave: uid || c.id, nome: uid ? nomeUsuario(uid) : String(c.id) };
      });
  }

  function listarGrupos() {
    return canaisPrivados()
      .filter(function (c) {
        return c.type === 3;
      })
      .map(function (c) {
        var nome = c.name;
        if (!nome) {
          nome = (c.recipients || []).slice(0, 3).map(nomeUsuario).join(", ") || "Grupo";
        }
        return { id: c.id, nome: nome };
      });
  }

  function listarServidores() {
    var gs = loja("GuildStore");
    var meu = meuIdAtual();
    var guilds = gs && gs.getGuilds ? gs.getGuilds() : {};
    return lista(guilds).map(function (g) {
      return { id: g.id, nome: g.name || String(g.id), dono: !!(meu && g.ownerId === meu) };
    });
  }

  function listarAmigos() {
    var rs = loja("RelationshipStore");
    var ids = rs && rs.getFriendIDs ? rs.getFriendIDs() : [];
    return lista(ids).map(function (id) {
      return { id: id, nome: nomeUsuario(id) };
    });
  }

  function listarPessoas() {
    var mapa = {};
    listarDMs().forEach(function (d) {
      mapa[d.chave] = d.nome;
    });
    listarAmigos().forEach(function (a) {
      if (!mapa[a.id]) mapa[a.id] = a.nome;
    });
    return Object.keys(mapa)
      .map(function (k) {
        return { chave: k, nome: mapa[k] };
      })
      .sort(function (a, b) {
        return a.nome.toLowerCase() < b.nome.toLowerCase() ? -1 : 1;
      });
  }

  function montarPlano() {
    var servidores = listarServidores();
    return {
      dms: listarDMs().filter(function (d) {
        return !protegido("pessoas", d.chave);
      }),
      amigos: listarAmigos().filter(function (a) {
        return !protegido("pessoas", a.id);
      }),
      grupos: listarGrupos().filter(function (g) {
        return !protegido("grupos", g.id);
      }),
      servidores: servidores.filter(function (s) {
        return !s.dono && !protegido("servidores", s.id);
      }),
      donos: servidores.filter(function (s) {
        return s.dono;
      }).length,
    };
  }

  // ---------- ritmo automatico ----------
  function subirRitmo() {
    ritmo.atraso = Math.min(Math.max(ritmo.atraso * 2, 500), ATRASO_MAX);
    ritmo.sucessos = 0;
  }

  function descerRitmo() {
    ritmo.sucessos++;
    if (ritmo.sucessos >= SUCESSOS_PARA_DESCER) {
      ritmo.sucessos = 0;
      ritmo.atraso = Math.max(Math.round(ritmo.atraso * 0.75), ATRASO_MIN);
    }
  }

  function lerCabecalho(resp, nome) {
    var hd = resp && resp.headers;
    if (!hd) return null;
    try {
      if (typeof hd.get === "function") return hd.get(nome);
      var achado = null;
      Object.keys(hd).forEach(function (k) {
        if (k.toLowerCase() === nome) achado = hd[k];
      });
      return achado;
    } catch (e) {
      return null;
    }
  }

  // se o Discord avisa que o limite acabou, espera o tempo que ele pede antes de continuar
  function esperaDosCabecalhos(resp) {
    var restante = lerCabecalho(resp, "x-ratelimit-remaining");
    var reset = lerCabecalho(resp, "x-ratelimit-reset-after");
    if (restante !== null && restante !== undefined && Number(restante) === 0 && reset) {
      var ms = Math.ceil(Number(reset) * 1000);
      if (ms > 0 && ms < 120000) return ms + 50;
    }
    return 0;
  }

  function pausa(resp) {
    var base = ritmo.atraso + Math.floor(Math.random() * Math.max(50, ritmo.atraso * 0.2));
    return esperar(Math.max(base, esperaDosCabecalhos(resp)));
  }

  function comRetentativa(fazer) {
    var tentativa = 0;
    function tentar() {
      return fazer().then(
        function (resp) {
          descerRitmo();
          return resp;
        },
        function (e) {
          if (e && e.status === 429 && tentativa < MAX_RETENTATIVAS_429) {
            tentativa++;
            subirRitmo();
            var espera = e.body && e.body.retry_after ? e.body.retry_after * 1000 : 5000;
            espera = Math.max(espera, 1000);
            log("Limite do Discord. Esperando " + Math.round(espera / 1000) + "s.");
            return esperar(espera + 200 * tentativa).then(tentar);
          }
          throw e;
        }
      );
    }
    return tentar();
  }

  // ---------- acoes ----------
  // resolve true se feito (ou ja nao existia), false se falhou
  function apagarUrl(api, url) {
    if (estado.parar) return Promise.resolve(false);
    return comRetentativa(function () {
      return api.del({ url: url });
    }).then(
      function (resp) {
        estado.falhasSeguidas = 0;
        return pausa(resp).then(function () {
          return true;
        });
      },
      function (e) {
        if (e && e.status === 404) {
          estado.falhasSeguidas = 0;
          return pausa().then(function () {
            return true;
          });
        }
        estado.falhasSeguidas++;
        log("Falha: " + descreverErro(e) + " (" + url.replace(/\d{6,}/g, "#") + ")");
        if (estado.falhasSeguidas >= MAX_FALHAS_SEGUIDAS) {
          estado.parar = true;
          log("Muitas falhas seguidas. Interrompido por seguranca.");
        }
        return pausa().then(function () {
          return false;
        });
      }
    );
  }

  function ehMinhaApagavel(m) {
    return !!(m && m.author && m.author.id === meuId && (m.type === 0 || m.type === 19));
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
        cont.minhas += minhas.length;
        var ultimo = msgs[msgs.length - 1].id;
        var seq = Promise.resolve();
        if (apagar) {
          minhas.forEach(function (m) {
            seq = seq.then(function () {
              return apagarUrl(api, "/channels/" + canal.id + "/messages/" + m.id).then(function (ok) {
                if (ok) cont.feitas++;
                else cont.falhas++;
              });
            });
          });
        }
        return seq.then(function () {
          if (msgs.length < 100 || estado.parar) return;
          return pausa(resp).then(function () {
            return pagina(ultimo);
          });
        });
      });
    }
    return pagina(null);
  }

  function percorrer(rotulo, itens, fazerUm) {
    var i = 0;
    function proximo() {
      if (estado.parar || i >= itens.length) return Promise.resolve();
      var item = itens[i++];
      estado.progresso = rotulo + " " + i + "/" + itens.length;
      atualizar();
      return Promise.resolve()
        .then(function () {
          return fazerUm(item);
        })
        .then(null, function (e) {
          log(rotulo + " " + i + ": erro " + descreverErro(e));
        })
        .then(proximo);
    }
    return proximo();
  }

  function executar(apagar, retomar) {
    if (estado.rodando) return Promise.resolve();
    var api = achar("getAPIBaseURL", "get");
    var meu = meuIdAtual();
    if (!api || !api.del || !meu) {
      log("Nao foi possivel iniciar (API ou usuario nao achados).");
      estado.progresso = "Nao foi possivel iniciar.";
      atualizar();
      return Promise.resolve();
    }
    if (retomar && !temPendencia()) {
      log("Nada para retomar.");
      return Promise.resolve();
    }
    if (apagar && !retomar && !estado.simulou) {
      log("Rode a simulacao antes de executar.");
      return Promise.resolve();
    }
    var cfg = retomar ? storage.execucao.acoes : acoes();
    if (!cfg.mensagens && !cfg.amizades && !cfg.dms && !cfg.grupos && !cfg.servidores) {
      estado.progresso = "Ligue pelo menos uma acao.";
      atualizar();
      return Promise.resolve();
    }

    meuId = meu;
    var plano = montarPlano();
    var concluidas = {};
    if (apagar && !retomar) iniciarExecucao(cfg);
    if (apagar && retomar) concluidas = copiarObjeto(storage.execucao.dmsConcluidas);
    var dmsMensagens = plano.dms.filter(function (d) {
      return !concluidas[d.id];
    });
    estado.rodando = true;
    estado.parar = false;
    estado.falhasSeguidas = 0;
    ritmo.atraso = ATRASO_MIN;
    ritmo.sucessos = 0;
    var r = { mensagens: 0, amizades: 0, dms: 0, grupos: 0, servidores: 0, falhas: 0 };
    log((apagar ? (retomar ? "RETOMAR" : "EXECUTAR") : "SIMULACAO") + " | DMs " + plano.dms.length + ", amigos " + plano.amigos.length + ", grupos " + plano.grupos.length + ", servidores " + plano.servidores.length);

    var seq = Promise.resolve();

    if (cfg.mensagens) {
      seq = seq.then(function () {
        return percorrer(apagar ? "Apagando mensagens" : "Contando mensagens", dmsMensagens, function (c) {
          var cont = { minhas: 0, feitas: 0, falhas: 0 };
          return varrer(api, c, apagar, cont).then(function () {
            r.mensagens += apagar ? cont.feitas : cont.minhas;
            r.falhas += cont.falhas;
            if (apagar && !estado.parar && cont.falhas === 0) marcarDMConcluida(c.id);
          });
        });
      });
    }

    function etapaDelete(ativa, rotulo, itens, campo, urlDe) {
      if (!ativa) return;
      seq = seq.then(function () {
        if (!apagar) {
          r[campo] = itens.length;
          return;
        }
        return percorrer(rotulo, itens, function (item) {
          return apagarUrl(api, urlDe(item)).then(function (ok) {
            if (ok) r[campo]++;
            else r.falhas++;
          });
        });
      });
    }

    etapaDelete(cfg.amizades, "Removendo amizades", plano.amigos, "amizades", function (a) {
      return "/users/@me/relationships/" + a.id;
    });
    etapaDelete(cfg.dms, "Fechando DMs", plano.dms, "dms", function (d) {
      return "/channels/" + d.id;
    });
    etapaDelete(cfg.grupos, "Saindo de grupos", plano.grupos, "grupos", function (g) {
      return "/channels/" + g.id;
    });
    etapaDelete(cfg.servidores, "Saindo de servidores", plano.servidores, "servidores", function (s) {
      return "/users/@me/guilds/" + s.id;
    });

    return seq.then(function () {
      var interrompido = estado.parar;
      estado.rodando = false;
      var linhas = [];
      function item(ativa, texto) {
        if (ativa) linhas.push(texto);
      }
      if (apagar) {
        item(cfg.mensagens, "Mensagens apagadas: " + r.mensagens);
        item(cfg.amizades, "Amizades removidas: " + r.amizades);
        item(cfg.dms, "DMs fechadas: " + r.dms);
        item(cfg.grupos, "Grupos deixados: " + r.grupos);
        item(cfg.servidores, "Servidores deixados: " + r.servidores);
        item(r.falhas > 0, "Falhas: " + r.falhas);
        estado.simulou = false;
        if (interrompido) {
          estado.progresso = "Interrompido. Toque em Retomar para continuar.";
        } else {
          estado.progresso = "Concluido.";
          limparExecucao();
        }
      } else {
        item(cfg.mensagens, r.mensagens + " mensagens suas em " + plano.dms.length + " DMs");
        item(cfg.amizades, r.amizades + " amizades a remover");
        item(cfg.dms, r.dms + " DMs a fechar");
        item(cfg.grupos, r.grupos + " grupos a deixar");
        item(cfg.servidores, r.servidores + " servidores a deixar" + (plano.donos ? " (" + plano.donos + " seu, ignorado)" : ""));
        estado.simulou = !interrompido;
        estado.progresso = interrompido ? "Simulacao interrompida." : "Simulacao pronta.";
      }
      estado.resumo = linhas;
      log(estado.progresso + " " + linhas.join(" | "));
      atualizar();
    });
  }

  // ---------- migracao da versao 0.1 (whitelist por canal -> por pessoa) ----------
  function migrar() {
    try {
      if (storage.protegidos && typeof storage.protegidos === "object") {
        var dms = listarDMs();
        Object.keys(storage.protegidos).forEach(function (canalId) {
          if (!storage.protegidos[canalId]) return;
          dms.forEach(function (d) {
            if (String(d.id) === String(canalId)) definirProtecao("pessoas", d.chave, true);
          });
        });
        storage.protegidos = null;
      }
    } catch (e) {}
  }

  // ---------- tela do plugin ----------
  function Painel() {
    var React = metro.common.React;
    var RN = metro.common.ReactNative;
    var h = React.createElement;
    var tick = React.useState(0);
    var texto = React.useState("");
    var abertas = React.useState({});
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

    var COR_TEXTO = "#ffffff";
    var COR_SUAVE = "#b5bac1";
    var cfg = acoes();
    var rodando = estado.rodando;

    function alternar(chave) {
      var novo = {};
      Object.keys(abertas[0]).forEach(function (k) {
        novo[k] = abertas[0][k];
      });
      novo[chave] = !abertas[0][chave];
      abertas[1](novo);
    }

    function botao(chave, titulo, cor, aoPressionar, desativado) {
      return h(
        RN.TouchableOpacity,
        {
          key: chave,
          disabled: !!desativado,
          onPress: aoPressionar,
          style: { backgroundColor: desativado ? "#4e5058" : cor, padding: 12, borderRadius: 8, marginTop: 10 },
        },
        h(RN.Text, { style: { color: COR_TEXTO, textAlign: "center", fontWeight: "600" } }, titulo)
      );
    }

    function linhaSwitch(chave, nome, valor, aoMudar) {
      return h(RN.View, { key: chave, style: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 5 } }, [
        h(RN.Text, { key: "n", style: { color: COR_TEXTO, flex: 1, marginRight: 8 } }, nome),
        h(RN.Switch, { key: "s", value: valor, onValueChange: aoMudar }),
      ]);
    }

    function secao(chave, titulo, extra, conteudo, recuo) {
      var aberto = !!abertas[0][chave];
      return h(RN.View, { key: chave, style: { marginTop: recuo ? 4 : 14, marginLeft: recuo ? 12 : 0, borderTopWidth: recuo ? 0 : 1, borderColor: "#2b2d31", paddingTop: recuo ? 0 : 6 } }, [
        h(
          RN.TouchableOpacity,
          { key: "c", onPress: function () { alternar(chave); }, style: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 8 } },
          [
            h(RN.Text, { key: "t", style: { color: COR_TEXTO, fontSize: recuo ? 15 : 16, fontWeight: "600" } }, titulo),
            h(RN.Text, { key: "e", style: { color: COR_SUAVE } }, (extra ? extra + "   " : "") + (aberto ? "▾" : "▸")),
          ]
        ),
        aberto ? h(RN.View, { key: "b" }, conteudo()) : null,
      ]);
    }

    function textoProtegidos(tipo) {
      var n = contarProtegidos(tipo);
      return n ? n + " protegidos" : "";
    }

    var filhos = [];
    filhos.push(h(RN.Text, { key: "h", style: { color: COR_TEXTO, fontSize: 20, fontWeight: "700" } }, NOME));
    filhos.push(h(RN.Text, { key: "p", style: { color: COR_SUAVE, marginTop: 2 } }, estado.progresso));

    if (rodando) {
      filhos.push(botao("par", "Parar", "#f59e0b", function () { estado.parar = true; log("Parada pedida."); }, false));
    } else {
      if (temPendencia()) {
        filhos.push(
          h(RN.View, { key: "pend", style: { marginTop: 12, padding: 12, borderRadius: 8, backgroundColor: "#2b2d31" } }, [
            h(RN.Text, { key: "pt", style: { color: COR_TEXTO } }, "Existe uma execução interrompida."),
            botao("ret", "Retomar", "#22c55e", function () { executar(true, true); }, false),
            h(
              RN.TouchableOpacity,
              { key: "desc", onPress: function () { limparExecucao(); log("Execucao pendente descartada."); atualizar(); }, style: { paddingVertical: 10 } },
              h(RN.Text, { style: { color: COR_SUAVE, textAlign: "center" } }, "Descartar")
            ),
          ])
        );
      }
      var rotulosAcoes = [
        ["mensagens", "Apagar minhas mensagens (DMs)"],
        ["amizades", "Remover amizades"],
        ["dms", "Fechar DMs"],
        ["grupos", "Sair de grupos"],
        ["servidores", "Sair de servidores"],
      ];
      filhos.push(
        h(
          RN.View,
          { key: "ac", style: { marginTop: 14 } },
          rotulosAcoes.map(function (a) {
            return linhaSwitch("a" + a[0], a[1], !!cfg[a[0]], function (v) {
              definirAcao(a[0], v);
              atualizar();
            });
          })
        )
      );
      filhos.push(botao("sim", "Simular", "#3b82f6", function () { executar(false); }, false));

      if (estado.resumo.length) {
        filhos.push(
          h(
            RN.View,
            { key: "res", style: { marginTop: 12 } },
            estado.resumo.map(function (l, i) {
              return h(RN.Text, { key: "r" + i, style: { color: COR_TEXTO, marginTop: 2 } }, l);
            })
          )
        );
      }

      if (estado.simulou) {
        filhos.push(
          h(RN.TextInput, {
            key: "in",
            value: texto[0],
            onChangeText: texto[1],
            placeholder: "Digite APAGAR para liberar",
            placeholderTextColor: "#80848e",
            autoCorrect: false,
            autoCapitalize: "characters",
            style: { color: COR_TEXTO, borderColor: "#4e5058", borderWidth: 1, borderRadius: 8, padding: 10, marginTop: 14 },
          })
        );
        filhos.push(botao("exe", "Executar", "#ed4245", function () { texto[1](""); executar(true); }, texto[0] !== "APAGAR"));
      }

      var totalProt = contarProtegidos("pessoas") + contarProtegidos("grupos") + contarProtegidos("servidores");
      filhos.push(
        secao("protecao", "Proteção", totalProt ? totalProt + " protegidos" : "", function () {
          return [
            secao("pessoas", "Pessoas", textoProtegidos("pessoas"), function () {
              return listarPessoas().map(function (p) {
                return linhaSwitch("p" + p.chave, p.nome, protegido("pessoas", p.chave), function (v) {
                  definirProtecao("pessoas", p.chave, v);
                  atualizar();
                });
              });
            }, true),
            secao("grupos", "Grupos", textoProtegidos("grupos"), function () {
              return listarGrupos().map(function (g) {
                return linhaSwitch("g" + g.id, g.nome, protegido("grupos", g.id), function (v) {
                  definirProtecao("grupos", g.id, v);
                  atualizar();
                });
              });
            }, true),
            secao("servidores", "Servidores", textoProtegidos("servidores"), function () {
              return listarServidores().map(function (s) {
                return linhaSwitch("s" + s.id, s.nome + (s.dono ? " (seu)" : ""), protegido("servidores", s.id), function (v) {
                  definirProtecao("servidores", s.id, v);
                  atualizar();
                });
              });
            }, true),
          ];
        })
      );
    }

    filhos.push(
      secao("logs", "Logs", "", function () {
        var itens = [botao("cp", "Copiar logs", "#4e5058", copiarLogs, false)];
        estado.linhas.slice(-12).forEach(function (l, i) {
          itens.push(h(RN.Text, { key: "l" + i, style: { color: COR_SUAVE, fontSize: 12, marginTop: 2 } }, l));
        });
        return itens;
      })
    );

    return h(RN.ScrollView, { style: { backgroundColor: "#1e1f22" }, contentContainerStyle: { padding: 14 } }, filhos);
  }

  return {
    onLoad: function () {
      acoes();
      protecao();
      migrar();
    },
    onUnload: function () {
      estado.parar = true;
    },
    settings: Painel,
    _core: {
      estado: estado,
      ritmo: ritmo,
      executar: executar,
      montarPlano: montarPlano,
      definirProtecao: definirProtecao,
      definirAcao: definirAcao,
      esperaDosCabecalhos: esperaDosCabecalhos,
      temPendencia: temPendencia,
    },
  };
})();
