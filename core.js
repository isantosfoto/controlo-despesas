/* Controlo de Despesas — motor de cálculo.
   Totais nunca são gravados: calculam-se sempre das entradas,
   com as regras do Orcamento_AAAA.xlsx. Sem dependências. */
(function (global) {
  'use strict';
  var MESES = ['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'];
  var MESES_NOME = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];

  function round2(v){ return Math.round((v + Number.EPSILON) * 100) / 100; }
  function soma(arr){ return round2(arr.reduce(function(a,b){ return a + (b||0); }, 0)); }

  /* Avaliador seguro de expressões tipo 12,5+30, 800-35,9, (10+5)*2, 50% */
  function evalExpressao(expr){
    if (expr == null) return null;
    var s = String(expr).trim().replace(/^=/,'').replace(/\s+/g,'').replace(/,/g,'.');
    if (!s) return null;
    if (!/^[0-9.+\-*/()%]+$/.test(s)) return null;
    var i = 0;
    function parseExpr(){
      var v = parseTerm();
      while (s[i] === '+' || s[i] === '-'){ var op = s[i++]; var r = parseTerm(); v = op === '+' ? v + r : v - r; }
      return v;
    }
    function parseTerm(){
      var v = parseFactor();
      while (s[i] === '*' || s[i] === '/'){ var op = s[i++]; var r = parseFactor(); v = op === '*' ? v * r : v / r; }
      return v;
    }
    function parseFactor(){
      var v;
      if (s[i] === '('){ i++; v = parseExpr(); if (s[i] === ')') i++; }
      else if (s[i] === '-'){ i++; v = -parseFactor(); }
      else if (s[i] === '+'){ i++; v = parseFactor(); }
      else {
        var m = /^[0-9]*\.?[0-9]+/.exec(s.slice(i));
        if (!m) throw new Error('expressão inválida');
        v = parseFloat(m[0]); i += m[0].length;
      }
      if (s[i] === '%'){ i++; v = v / 100; }
      return v;
    }
    try {
      var v = parseExpr();
      if (i !== s.length || !isFinite(v)) return null;
      return round2(v);
    } catch(e){ return null; }
  }

  function valorCelula(cel){
    if (!cel || cel.origem !== 'entrada') return null;
    if (cel.expressao != null && cel.expressao !== ''){
      var v = evalExpressao(cel.expressao);
      if (v != null) return v;
    }
    return (typeof cel.valor === 'number') ? cel.valor : null;
  }

  function mesesEntrada(linha){
    return MESES.map(function(m){ return valorCelula(linha.meses ? linha.meses[m] : null); });
  }
  function somaMeses(listas){
    var out = new Array(12).fill(0);
    listas.forEach(function(l){ for (var i=0;i<12;i++) out[i] += (l[i]||0); });
    return out; /* precisão total como no Excel; arredonda-se só ao mostrar/totalizar */
  }
  function zeros(){ return new Array(12).fill(0); }

  /* Calcula um bloco. overrides: {indiceLinha: [12 valores]} para linhas
     calculadas especiais (minha parte, cartão, acertos, contribuição Ivan).
     Linha "total": soma as linhas contribuintes desde o total anterior;
     se não houver contribuintes, soma os totais anteriores do bloco
     (ex.: Total automóvel = subtotais). */
  function calcBloco(bloco, overrides){
    overrides = overrides || {};
    var linhas = [], segmento = [], totaisAnteriores = [];
    (bloco.linhas || []).forEach(function(linha, idx){
      var meses;
      if (overrides[idx]) meses = overrides[idx].slice();
      else if (linha.tipo === 'total'){
        meses = segmento.length ? somaMeses(segmento) : somaMeses(totaisAnteriores);
      } else if (linha.tipo === 'calculado'){
        meses = zeros();
      } else {
        meses = mesesEntrada(linha).map(function(v){ return v == null ? 0 : v; });
      }
      var temEntrada = mesesEntrada(linha).some(function(v){ return v != null; });
      linhas.push({ meses: meses, total: soma(meses), temEntrada: temEntrada });
      if (linha.tipo === 'total'){ totaisAnteriores.push(meses); segmento = []; }
      else if (linha.tipo !== 'calculado' && !overrides[idx]) segmento.push(meses);
      else if (overrides[idx] && linha.tipo !== 'titulo') segmento.push(meses);
    });
    return { linhas: linhas };
  }

  function blocoPorId(folha, id){
    return (folha.blocos || []).filter(function(b){ return b.id === id; })[0] || { id:id, titulo:id, linhas:[] };
  }
  function indiceLinha(bloco, nome){
    for (var i=0;i<(bloco.linhas||[]).length;i++) if (bloco.linhas[i].nome === nome) return i;
    return -1;
  }
  function totalDoBloco(calc, bloco){
    /* total do bloco = última linha total; exceções tratadas em calcAno */
    var idx = -1;
    (bloco.linhas||[]).forEach(function(l,i){ if (l.tipo === 'total') idx = i; });
    if (idx < 0) return { meses: zeros(), total: 0 };
    return { meses: calc.linhas[idx].meses, total: calc.linhas[idx].total };
  }

  function calcAno(data){
    var def = data.definicoes || {};
    var pctLara = (typeof def.percentagem_minha_parte_lara === 'number') ? def.percentagem_minha_parte_lara : 0.5;
    var P = {}, C = {};

    /* ---- Pessoal ---- */
    ['rendimentos','contribuicao_casa','automovel','servicos','despesas_bandas',
     'restauracao','creditos','poupanca_moey','compras_outros'].forEach(function(id){
      var b = blocoPorId(data.pessoal, id);
      P[id] = calcBloco(b); P[id].totalBloco = totalDoBloco(P[id], b);
    });
    /* Lara: minha parte = total pago x % */
    (function(){
      var b = blocoPorId(data.pessoal, 'despesas_lara');
      var base = calcBloco(b);
      var iTotal = indiceLinha(b, 'Total pago (100%)');
      var iParte = indiceLinha(b, 'Minha parte');
      var totalPago = iTotal >= 0 ? base.linhas[iTotal].meses : zeros();
      var overrides = {};
      if (iParte >= 0) overrides[iParte] = totalPago.map(function(v){ return v * pctLara; });
      P.despesas_lara = calcBloco(b, overrides);
      P.despesas_lara.totalBloco = iParte >= 0
        ? { meses: P.despesas_lara.linhas[iParte].meses, total: P.despesas_lara.linhas[iParte].total }
        : { meses: zeros(), total: 0 };
      P.despesas_lara.totalPago = { meses: totalPago, total: soma(totalPago) };
    })();
    var categoriasP = [
      ['contribuicao_casa','Contribuição Casa'], ['automovel','Automóvel'],
      ['despesas_lara','Despesas Lara (minha parte)'], ['servicos','Serviços / Subscrições'],
      ['despesas_bandas','Despesas Bandas'], ['restauracao','Restauração e Alojamento'],
      ['creditos','Créditos, Comissões & Taxas'], ['poupanca_moey','Poupança Moey'],
      ['compras_outros','Compras e Outros']
    ].map(function(par){
      return { id: par[0], titulo: par[1], meses: P[par[0]].totalBloco.meses, total: P[par[0]].totalBloco.total };
    });
    var despesasMesP = somaMeses(categoriasP.map(function(c){ return c.meses; }));
    (function(){
      var b = blocoPorId(data.pessoal, 'total_despesas');
      var overrides = {}; if (b.linhas.length) overrides[0] = despesasMesP;
      P.total_despesas = calcBloco(b, overrides);
      P.total_despesas.totalBloco = { meses: despesasMesP, total: soma(despesasMesP) };
    })();
    /* Cartão refeição: saldo encadeado, fora do saldo pessoal */
    (function(){
      var b = blocoPorId(data.pessoal, 'cartao_refeicao');
      var iIni = indiceLinha(b,'Saldo inicial'), iCar = indiceLinha(b,'Carregamento'),
          iCasa = indiceLinha(b,'Gasto em casa'), iFim = indiceLinha(b,'Saldo final'),
          iGasto = indiceLinha(b,'Gasto em refeições');
      var entrada = function(idx){ return idx>=0 ? mesesEntrada(b.linhas[idx]) : new Array(12).fill(null); };
      var iniE = entrada(iIni), car = entrada(iCar), casa = entrada(iCasa), fimE = entrada(iFim);
      var ini = [], gasto = [];
      for (var m=0;m<12;m++){
        ini[m] = m === 0 ? (iniE[0]||0) : (fimE[m-1] == null ? 0 : fimE[m-1]);
        gasto[m] = fimE[m] == null ? 0 : round2(ini[m] + (car[m]||0) - (casa[m]||0) - fimE[m]);
      }
      var overrides = {};
      if (iIni >= 0) overrides[iIni] = ini;
      if (iGasto >= 0) overrides[iGasto] = gasto;
      P.cartao_refeicao = calcBloco(b, overrides);
      P.cartao_refeicao.totalBloco = { meses: gasto, total: soma(gasto) };
      P.cartao = {
        saldoInicial: ini, carregamento: car.map(function(v){return v||0;}),
        gastoCasa: casa.map(function(v){return v||0;}), saldoFinal: fimE,
        gastoRefeicoes: gasto,
        saldoAtual: (function(){ for (var m=11;m>=0;m--) if (fimE[m]!=null) return fimE[m]; return ini[0]||0; })()
      };
    })();
    var rendimentosMesP = P.rendimentos.totalBloco.meses;
    var balancoMesP = rendimentosMesP.map(function(v,i){ return v - despesasMesP[i]; });
    var saldoMesP = []; var acc = def.saldo_inicial_pessoal || 0;
    balancoMesP.forEach(function(v){ acc = acc + v; saldoMesP.push(acc); });
    (function(){
      var b = blocoPorId(data.pessoal, 'resumo');
      var overrides = {};
      ['Rendimentos','Despesas','Balanço do mês','Saldo da conta'].forEach(function(nome,k){
        var i = indiceLinha(b, nome);
        if (i >= 0) overrides[i] = [rendimentosMesP, despesasMesP, balancoMesP, saldoMesP][k];
      });
      P.resumo = calcBloco(b, overrides);
      P.resumo.totalBloco = { meses: saldoMesP, total: saldoMesP[11] };
    })();

    /* ---- Casa ---- */
    (function(){
      var b = blocoPorId(data.casa, 'entradas');
      var iIvan = -1;
      (b.linhas||[]).forEach(function(l,i){ if (l.nome && /contribui/i.test(l.nome) && iIvan < 0) iIvan = i; });
      var overrides = {};
      if (iIvan >= 0) overrides[iIvan] = P.contribuicao_casa.totalBloco.meses;
      C.entradas = calcBloco(b, overrides);
      C.entradas.totalBloco = totalDoBloco(C.entradas, b);
      C.entradas.indiceIvan = iIvan;
    })();
    ['despesas_casa','compras','outros','obras_mobiliario'].forEach(function(id){
      var b = blocoPorId(data.casa, id);
      C[id] = calcBloco(b); C[id].totalBloco = totalDoBloco(C[id], b);
    });
    var categoriasC = [
      ['despesas_casa','Despesas Casa'], ['compras','Compras'],
      ['outros','Outros'], ['obras_mobiliario','Obras | Mobiliário']
    ].map(function(par){
      return { id: par[0], titulo: par[1], meses: C[par[0]].totalBloco.meses, total: C[par[0]].totalBloco.total };
    });
    var despesasMesC = somaMeses(categoriasC.map(function(c){ return c.meses; }));
    (function(){
      var b = blocoPorId(data.casa, 'total_despesas');
      var overrides = {}; if (b.linhas.length) overrides[0] = despesasMesC;
      C.total_despesas = calcBloco(b, overrides);
      C.total_despesas.totalBloco = { meses: despesasMesC, total: soma(despesasMesC) };
    })();
    /* Acertos com a Filipa, fora do saldo */
    (function(){
      var b = blocoPorId(data.casa, 'acertos_filipa');
      var entrada = function(nome){
        var i = indiceLinha(b, nome);
        return i >= 0 ? mesesEntrada(b.linhas[i]) : new Array(12).fill(null);
      };
      var ordenado = entrada('Ordenado Filipa'), reter = entrada('A reter (contribuição)'),
          filipaCasa = entrada('Filipa → Casa'), casaFilipa = entrada('Casa → Filipa');
      var ajuste = [], transferir = [];
      for (var m=0;m<12;m++){
        ajuste[m] = round2((casaFilipa[m]||0) - (filipaCasa[m]||0));
        transferir[m] = ordenado[m] == null ? 0 : round2(ordenado[m] - (reter[m]||0) + ajuste[m]);
      }
      var overrides = {};
      var iA = indiceLinha(b,'Ajuste'), iT = indiceLinha(b,'A transferir para a Filipa');
      if (iA >= 0) overrides[iA] = ajuste;
      if (iT >= 0) overrides[iT] = transferir;
      C.acertos_filipa = calcBloco(b, overrides);
      C.acertos_filipa.totalBloco = { meses: transferir, total: soma(transferir) };
      C.acertos = { ajuste: ajuste, transferir: transferir, ordenado: ordenado };
    })();
    var entradasMesC = C.entradas.totalBloco.meses;
    var balancoMesC = entradasMesC.map(function(v,i){ return v - despesasMesC[i]; });
    var saldoMesC = []; acc = def.saldo_inicial_conjunta || 0;
    balancoMesC.forEach(function(v){ acc = acc + v; saldoMesC.push(acc); });
    (function(){
      var b = blocoPorId(data.casa, 'resumo');
      var overrides = {};
      ['Entradas','Despesas','Balanço do mês','Saldo da conta'].forEach(function(nome,k){
        var i = indiceLinha(b, nome);
        if (i >= 0) overrides[i] = [entradasMesC, despesasMesC, balancoMesC, saldoMesC][k];
      });
      C.resumo = calcBloco(b, overrides);
      C.resumo.totalBloco = { meses: saldoMesC, total: saldoMesC[11] };
    })();
    /* Contribuições reais e custo real da casa */
    var bEntradas = blocoPorId(data.casa, 'entradas');
    var iFilipa = indiceLinha(bEntradas, 'Filipa · contribuição');
    var ivanConta = P.contribuicao_casa.totalBloco.meses;
    var ivanCartao = P.cartao.gastoCasa;
    var filipaConta = iFilipa >= 0 ? C.entradas.linhas[iFilipa].meses : zeros();
    var ivanTotal = ivanConta.map(function(v,i){ return round2(v + ivanCartao[i]); });
    var mesesComDespesa = despesasMesC.filter(function(v){ return v > 0; }).length;
    var custoRealAno = round2(soma(despesasMesC) + soma(ivanCartao));

    /* ---- Trabalhos e previsões ---- */
    var trabalhos = data.trabalhos || [];
    var previsto = soma(trabalhos.map(function(t){ return t.valor || 0; }));
    var recebido = soma(trabalhos.filter(function(t){ return t.estado === 'Pago'; })
                                 .map(function(t){ return t.valor || 0; }));
    var previsoes = data.previsao_compras_obras || [];

    return {
      pessoal: {
        blocos: P, categorias: categoriasP,
        rendimentosMes: rendimentosMesP, despesasMes: despesasMesP,
        balancoMes: balancoMesP, saldoMes: saldoMesP,
        rendimentosAno: soma(rendimentosMesP), despesasAno: soma(despesasMesP),
        balancoAno: soma(balancoMesP), saldoFimAno: round2(saldoMesP[11]),
        cartao: P.cartao
      },
      casa: {
        blocos: C, categorias: categoriasC,
        entradasMes: entradasMesC, despesasMes: despesasMesC,
        balancoMes: balancoMesC, saldoMes: saldoMesC,
        entradasAno: soma(entradasMesC), despesasAno: soma(despesasMesC),
        balancoAno: soma(balancoMesC), saldoFimAno: round2(saldoMesC[11]),
        acertos: C.acertos,
        contribuicoes: {
          ivanConta: ivanConta, ivanCartao: ivanCartao, ivanTotal: ivanTotal,
          filipaConta: filipaConta,
          reembolsosOutros: entradasMesC.map(function(v,i){ return round2(v - ivanConta[i] - filipaConta[i]); }),
          pctIvan: ivanTotal.map(function(v,i){
            var t = v + filipaConta[i]; return t > 0 ? v / t : null;
          })
        },
        custoRealAno: custoRealAno,
        custoRealMedia: mesesComDespesa ? round2(custoRealAno / mesesComDespesa) : 0
      },
      trabalhos: {
        previsto: previsto, recebido: recebido,
        porReceber: round2(previsto - recebido),
        porReceberLista: trabalhos.filter(function(t){ return t.estado !== 'Pago'; })
      },
      previsoes: {
        totalPrevisto: soma(previsoes.filter(function(p){ return p.estado === 'Previsto'; })
                                     .map(function(p){ return p.valor || 0; }))
      }
    };
  }

  var fmtEUR = new Intl.NumberFormat('pt-PT', { style:'currency', currency:'EUR' });
  function eur(v){ return fmtEUR.format(v || 0); }
  function eurCurto(v){
    return new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 0 }).format(v || 0) + ' €';
  }
  function num(v){
    if (v == null || v === 0) return '–';
    return new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
  }

  var api = { MESES: MESES, MESES_NOME: MESES_NOME, evalExpressao: evalExpressao,
              valorCelula: valorCelula, calcAno: calcAno, round2: round2, soma: soma,
              eur: eur, eurCurto: eurCurto, num: num, blocoPorId: blocoPorId };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CDCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
