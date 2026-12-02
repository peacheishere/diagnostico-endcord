(function () {
  "use strict";

  var metro = vendetta.metro;
  var showToast = vendetta.ui.toasts.showToast;

  var IMAGEM_URL = "https://www.google.com/images/branding/googlelogo/1x/googlelogo_color_272x92dp.png";
  var linhas = ["RELATORIO v3"];
  var modulo = null;
  var pasta = null;
  var WV = null;
  var estado = { texto: "Aguardando testes..." };

  function curto(t, max) {
    t = String(t);
    return t.length > max ? t.slice(0, max) + "..." : t;
  }

  function copiar() {
    try {
      var cb = metro.common.clipboard;
      cb.setString(linhas.join("\n"));
      showToast("Relatório copiado. Cole no chat.");
    } catch (e) {
      showToast("Erro ao copiar: " + curto(String(e), 150));
    }
  }

  function tentar(nome, fn) {
    try {
      return Promise.resolve(fn()).then(function (r) {
        linhas.push(nome + ": ok" + (r === undefined ? "" : " -> " + curto(JSON.stringify(r), 150)));
        return true;
      }, function (e) {
        linhas.push(nome + ": falhou -> " + curto(String(e), 200));
        return false;
      });
    } catch (e) {
      linhas.push(nome + ": erro -> " + curto(String(e), 200));
      return Promise.resolve(false);
    }
  }

  function procurarWebView() {
    var achados = [];
    var tentativas = [
      ["findByName", function () { return metro.findByName("WebView"); }],
      ["findByDisplayName", function () { return metro.findByDisplayName("WebView"); }],
      ["findByProps(WebView)", function () { var m = metro.findByProps("WebView"); return m && m.WebView; }],
    ];
    tentativas.forEach(function (t) {
      try {
        var r = t[1]();
        if (r) {
          achados.push(t[0]);
          if (!WV) WV = r;
        }
      } catch (e) {}
    });
    linhas.push("WEBVIEW achado por: " + (achados.length ? achados.join(", ") : "nenhum"));
    try {
      var nm = Object.keys(metro.common.ReactNative.NativeModules || {}).filter(function (k) {
        return /web/i.test(k);
      });
      linhas.push("NativeModules com 'web': " + (nm.length ? nm.join(", ") : "nenhum"));
    } catch (e) {}
  }

  function blobParaBase64(blob) {
    return new Promise(function (resolve, reject) {
      var leitor = new FileReader();
      leitor.onloadend = function () {
        var r = String(leitor.result || "");
        var i = r.indexOf(",");
        resolve(i >= 0 ? r.slice(i + 1) : r);
      };
      leitor.onerror = function () { reject(new Error("FileReader falhou")); };
      leitor.readAsDataURL(blob);
    });
  }

  function executar() {
    try {
      modulo = metro.findByProps("writeFile");
    } catch (e) {}
    if (!modulo) {
      linhas.push("writeFile não encontrado");
      estado.texto = "writeFile não encontrado";
      copiar();
      return;
    }
    try {
      pasta = modulo.getConstants().DocumentsDirPath;
    } catch (e) {}
    linhas.push("PASTA: " + pasta);
    if (!pasta) {
      copiar();
      return;
    }

    procurarWebView();

    var html =
      "<html><body style=\"font-family:sans-serif\"><h1 id=\"t\">HTML carregou (sem JS)</h1>" +
      "<p id=\"i\">imagem: aguardando</p><img id=\"im\" src=\"imagem.png\" onload=\"document.getElementById('i').textContent='imagem relativa: ok'\" onerror=\"document.getElementById('i').textContent='imagem relativa: FALHOU'\">" +
      "<script>document.getElementById('t').textContent='HTML e JS: ok';</script></body></html>";

    tentar("1 gravar teste.html", function () {
      return modulo.writeFile("documents", "teste.html", html, "utf8");
    })
      .then(function () {
        return tentar("2 baixar imagem e gravar imagem.png", function () {
          return fetch(IMAGEM_URL)
            .then(function (r) {
              if (!r.ok) throw new Error("HTTP " + r.status);
              return r.blob();
            })
            .then(function (b) {
              return blobParaBase64(b);
            })
            .then(function (b64) {
              return modulo.writeFile("documents", "imagem.png", b64, "base64").then(function () {
                return "base64 de " + b64.length + " caracteres";
              });
            });
        });
      })
      .then(function () {
        return tentar("3 fileExists imagem.png", function () {
          return modulo.fileExists(pasta + "/imagem.png");
        });
      })
      .then(function () {
        return tentar("4 gravar arquivo grande (~3,7 MB em base64)", function () {
          var grande = new Array(5000001).join("A");
          return modulo.writeFile("documents", "grande.bin", grande, "base64");
        });
      })
      .then(function () {
        return tentar("5 removeFile grande.bin", function () {
          return modulo.removeFile("documents", "grande.bin");
        });
      })
      .then(function () {
        estado.texto = "Testes terminados. Toque em Abrir página de teste.";
        copiar();
      });
  }

  function Painel() {
    var React = metro.common.React;
    var RN = metro.common.ReactNative;
    var h = React.createElement;
    var aberto = React.useState(false);
    var msg = React.useState("");

    var filhos = [
      h(RN.Text, { key: "t", style: { color: "#fff", fontSize: 16, margin: 12 } }, estado.texto),
      h(RN.TouchableOpacity, {
        key: "b1",
        onPress: copiar,
        style: { backgroundColor: "#3b82f6", margin: 12, padding: 12, borderRadius: 8 },
      }, h(RN.Text, { style: { color: "#fff", textAlign: "center" } }, "Copiar relatório")),
      h(RN.TouchableOpacity, {
        key: "b2",
        onPress: function () { aberto[1](!aberto[0]); },
        style: { backgroundColor: "#22c55e", margin: 12, padding: 12, borderRadius: 8 },
      }, h(RN.Text, { style: { color: "#fff", textAlign: "center" } }, aberto[0] ? "Fechar página de teste" : "Abrir página de teste")),
      h(RN.Text, { key: "m", style: { color: "#fff", margin: 12 } }, msg[0]),
    ];

    if (aberto[0]) {
      if (!WV) {
        filhos.push(h(RN.Text, { key: "sem", style: { color: "#f87171", margin: 12 } }, "WebView não encontrado neste app."));
      } else {
        filhos.push(
          h(WV, {
            key: "wv",
            style: { height: 400, margin: 12 },
            originWhitelist: ["*"],
            allowFileAccess: true,
            allowUniversalAccessFromFileURLs: true,
            allowFileAccessFromFileURLs: true,
            javaScriptEnabled: true,
            source: { uri: "file://" + pasta + "/teste.html" },
            onLoad: function () { msg[1]("WebView: página carregou"); linhas.push("WEBVIEW onLoad: ok"); },
            onError: function (e) {
              var d = e && e.nativeEvent && e.nativeEvent.description;
              msg[1]("WebView: erro " + d);
              linhas.push("WEBVIEW onError: " + d);
            },
          })
        );
      }
    }
    return h(RN.ScrollView, {}, filhos);
  }

  return {
    onLoad: function () {
      executar();
    },
    onUnload: function () {},
    settings: Painel,
  };
})();
