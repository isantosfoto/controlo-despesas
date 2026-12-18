/* Importador do Orcamento_AAAA.xlsx no browser, sem bibliotecas.
   Lê o .xlsx (zip+XML), preserva as somas do Ivan como expressões
   editáveis e devolve dados no mesmo schema de dados-AAAA.json.
   A estrutura (blocos/linhas) vem do modelo da app: o Excel do Ivan
   tem sempre a mesma grelha. Nunca escreve no Excel. */
(function (global) {
  'use strict';
  var MESES = ['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'];
  var SIMPLE = /^=[0-9\s.,+\-*/()%]+$/;

  function descodificarEntidades(s){
    return String(s == null ? '' : s)
      .replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"')
      .replace(/&apos;/g,"'").replace(/&#(\d+);/g,function(_,n){ return String.fromCharCode(+n); })
      .replace(/&amp;/g,'&');
  }
  function atributo(tag, nome){
    var m = new RegExp(nome + '="([^"]*)"').exec(tag);
    return m ? descodificarEntidades(m[1]) : null;
  }

  async function inflar(bytes){
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function lerZip(buffer){
    var view = new DataView(buffer), bytes = new Uint8Array(buffer);
    var eocd = -1;
    for (var i = bytes.length - 22; i >= 0; i--){
      if (view.getUint32(i, true) === 0x06054b50){ eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Ficheiro .xlsx inválido (zip não encontrado).');
    var total = view.getUint16(eocd + 10, true);
    var pos = view.getUint32(eocd + 16, true);
    var ficheiros = {};
    var dec = new TextDecoder();
    for (var n = 0; n < total; n++){
      if (view.getUint32(pos, true) !== 0x02014b50) break;
      var metodo = view.getUint16(pos + 10, true);
      var tamComp = view.getUint32(pos + 20, true);
      var tamNome = view.getUint16(pos + 28, true);
      var tamExtra = view.getUint16(pos + 30, true);
      var tamComent = view.getUint16(pos + 32, true);
      var offsetLocal = view.getUint32(pos + 42, true);
      var nome = dec.decode(bytes.slice(pos + 46, pos + 46 + tamNome));
      var tamNomeLocal = view.getUint16(offsetLocal + 26, true);
      var tamExtraLocal = view.getUint16(offsetLocal + 28, true);
      var inicio = offsetLocal + 30 + tamNomeLocal + tamExtraLocal;
      var dados = bytes.slice(inicio, inicio + tamComp);
      ficheiros[nome] = metodo === 8 ? await inflar(dados) : dados;
      pos += 46 + tamNome + tamExtra + tamComent;
    }
    return ficheiros;
  }

  function texto(ficheiros, nome){
    if (!ficheiros[nome]) return null;
    return new TextDecoder().decode(ficheiros[nome]);
  }

  function lerSharedStrings(xml){
    if (!xml) return [];
    var out = [], reSi = /<si>([\s\S]*?)<\/si>/g, m;
    while ((m = reSi.exec(xml))){
      var partes = [], reT = /<t[^>]*>([\s\S]*?)<\/t>/g, t;
      while ((t = reT.exec(m[1]))) partes.push(descodificarEntidades(t[1]));
      out.push(partes.join(''));
    }
    return out;
  }

  function lerFolha(xml, shared){
    var celulas = {};
    var reC = /<c\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, m;
    while ((m = reC.exec(xml))){
      var coord = atributo(m[1], 'r'), tipo = atributo(m[1], 't');
      if (!coord) continue;
      var corpo = m[2] || '';
      var f = /<f[^>]*>([\s\S]*?)<\/f>/.exec(corpo);
      var v = /<v>([\s\S]*?)<\/v>/.exec(corpo);
      var valor = null;
      if (tipo === 'inlineStr'){
        var partes = [], reT = /<t[^>]*>([\s\S]*?)<\/t>/g, t;
        while ((t = reT.exec(corpo))) partes.push(descodificarEntidades(t[1]));
        valor = partes.join('');
      } else if (v){
        if (tipo === 's') valor = shared[parseInt(v[1], 10)];
        else if (tipo === 'str' || tipo === 'e') valor = descodificarEntidades(v[1]);
        else if (tipo === 'b') valor = v[1] === '1';
        else valor = parseFloat(v[1]);
      }
      celulas[coord] = { valor: valor, formula: f ? '=' + descodificarEntidades(f[1]) : null };
    }
    return celulas;
  }

  function serialParaData(n){
    if (typeof n !== 'number' || !isFinite(n)) return n;
    var d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  function round2(v){ return Math.round((v + Number.EPSILON) * 100) / 100; }

  function converterCelula(cel, core){
    if (!cel) return { valor: null, origem: 'vazio' };
    if (cel.formula){
      if (SIMPLE.test(cel.formula) && /\d/.test(cel.formula)){
        return { valor: core.evalExpressao(cel.formula.slice(1)),
                 expressao: cel.formula.slice(1), origem: 'entrada' };
      }
      return { valor: (typeof cel.valor === 'number' ? round2(cel.valor) : (cel.valor || null)),
               formula: cel.formula, origem: 'calculado' };
    }
    if (cel.valor == null || cel.valor === '') return { valor: null, origem: 'vazio' };
    return { valor: (typeof cel.valor === 'number' ? round2(cel.valor) : cel.valor), origem: 'entrada' };
  }

  async function importarExcel(buffer, nomeFicheiro, modelo, core){
    var ficheiros = await lerZip(buffer);
    var shared = lerSharedStrings(texto(ficheiros, 'xl/sharedStrings.xml'));
    var wbXml = texto(ficheiros, 'xl/workbook.xml');
    var relsXml = texto(ficheiros, 'xl/_rels/workbook.xml.rels') || '';
    if (!wbXml) throw new Error('Ficheiro .xlsx inválido (sem workbook).');
    var rels = {}, m;
    var reRel = /<Relationship\s+([^>]*?)\/>/g;
    while ((m = reRel.exec(relsXml))) rels[atributo(m[1], 'Id')] = atributo(m[1], 'Target');
    var folhas = {};
    var reSheet = /<sheet\s+([^>]*?)\/>/g;
    while ((m = reSheet.exec(wbXml))){
      var nome = atributo(m[1], 'name');
      var rid = atributo(m[1], 'r:id');
      var alvo = rels[rid] || '';
      if (alvo.charAt(0) === '/') alvo = alvo.slice(1);
      else if (alvo.indexOf('xl/') !== 0) alvo = 'xl/' + alvo;
      var xml = texto(ficheiros, alvo);
      if (nome && xml) folhas[nome] = lerFolha(xml, shared);
    }
    ['Pessoal','Casa','Trabalhos','Definições'].forEach(function(f){
      if (!folhas[f]) throw new Error('Faltam folhas obrigatórias no Excel: ' + f);
    });
    var val = function(folha, coord){
      var c = folhas[folha][coord];
      return c ? c.valor : null;
    };
    var anoNome = /(\d{4})\.xlsx$/i.exec(nomeFicheiro || '');
    var anoDef = val('Definições', 'C6');
    var ano = (typeof anoDef === 'number' && anoDef) ? Math.round(anoDef)
            : (anoNome ? parseInt(anoNome[1], 10) : null);
    if (!ano) throw new Error('Ano não detetado (nome Orcamento_AAAA.xlsx ou Definições!C6).');

    var dados = JSON.parse(JSON.stringify(modelo));
    dados.meta = { fonte: nomeFicheiro, ano: ano, moeda: 'EUR',
                   exportado_em: new Date().toISOString(),
                   modelo: 'rubrica x mes; origem=entrada|calculado|vazio; expressao preservada' };
    dados.definicoes = {
      ano: ano,
      atualizado_a: serialParaData(val('Definições', 'C7')),
      saldo_inicial_pessoal: val('Definições', 'C8'),
      objetivo_saldo_fim_ano_pessoal: val('Definições', 'C9'),
      saldo_inicial_conjunta: val('Definições', 'C10'),
      nome_1: val('Definições', 'C11'), nome_2: val('Definições', 'C12'),
      percentagem_minha_parte_lara: val('Definições', 'C13'),
      estados_trabalhos: [6,7,8,9].map(function(r){ return val('Definições', 'E' + r); }).filter(Boolean),
      tipos_trabalho: [6,7,8,9,10].map(function(r){ return val('Definições', 'G' + r); }).filter(Boolean),
      notas: [17,18,19].map(function(r){ return val('Definições', 'B' + r); }).filter(Boolean)
    };
    [['pessoal','Pessoal'], ['casa','Casa']].forEach(function(par){
      dados[par[0]].blocos.forEach(function(bloco){
        bloco.linhas.forEach(function(linha){
          var r = linha.linha_excel;
          if (!r) return;
          var rotulo = val(par[1], 'B' + r);
          if (typeof rotulo === 'string' && rotulo) linha.rotulo_original = rotulo;
          if (linha.tipo !== 'valor_por_celula' && typeof rotulo === 'string' && rotulo)
            linha.nome = rotulo;
          var nota = val(par[1], 'P' + r);
          linha.nota = (typeof nota === 'string' && nota) ? nota : null;
          MESES.forEach(function(mes, i){
            linha.meses[mes] = converterCelula(folhas[par[1]][String.fromCharCode(67 + i) + r], core);
          });
          linha.total_ano = converterCelula(folhas[par[1]]['O' + r], core);
        });
      });
    });
    dados.trabalhos = []; dados.dados_faturacao = [];
    for (var r = 10; r <= 500; r++){
      var vals = ['B','C','D','E','F','G','H'].map(function(c){ return val('Trabalhos', c + r); });
      if (vals.some(function(v){ return v != null && v !== ''; })){
        dados.trabalhos.push({ linha_excel: r, data: serialParaData(vals[0]), tipo: vals[1],
          entidade: vals[2], local: vals[3],
          valor: (typeof vals[4] === 'number' ? round2(vals[4]) : vals[4]),
          fatura: vals[5], estado: vals[6] });
      }
      var fat = ['J','K','L'].map(function(c){ return val('Trabalhos', c + r); });
      if (fat.some(function(v){ return v != null && v !== ''; })){
        dados.dados_faturacao.push({ nif: fat[0] != null ? String(fat[0]) : null,
                                     entidade: fat[1], morada: fat[2] });
      }
    }
    dados.previsao_compras_obras = [];
    for (var p = 86; p <= 93; p++){
      var item = val('Casa', 'B' + p);
      if (item) dados.previsao_compras_obras.push({ linha_excel: p, item: item,
        valor: val('Casa', 'C' + p), estado: val('Casa', 'E' + p), nota: val('Casa', 'G' + p) });
    }
    return dados;
  }

  var api = { importarExcel: importarExcel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CDXlsx = api;
})(typeof window !== 'undefined' ? window : globalThis);
