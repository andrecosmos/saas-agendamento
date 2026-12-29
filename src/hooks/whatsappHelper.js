// src/utils/whatsappHelper.js

/**
 * Gera links do WhatsApp para confirmação, lembrete ou checkout de agendamento.
 * @param {Object} agendamento - Dados do agendamento (servico, profissional, data, horario, telefoneCliente, nomeCliente)
 * @param {Object} empresa - Dados da empresa (name)
 * @param {string} tipoFluxo - 'cliente', 'admin', 'reminder' ou 'payment'
 */
export function gerarLinkWhatsApp(agendamento, empresa, tipoFluxo = 'cliente') {
  if (!agendamento || !empresa) return '';

  const {
    servico,
    profissional,
    data,
    horario,
    telefoneCliente,
    nomeCliente,
    checkoutUrl,
    paymentAmount
  } = agendamento;
  const nomeEmpresa = empresa.name || 'Estabelecimento';
  
  // Limpa o telefone do cliente (independente de quem está clicando, a mensagem vai para o cliente)
  let telefoneLimpo = (telefoneCliente || '').replace(/\D/g, '');
  if (telefoneLimpo.length === 10 || telefoneLimpo.length === 11) {
    telefoneLimpo = `55${telefoneLimpo}`;
  }
  if (
    tipoFluxo !== 'cliente' &&
    (telefoneLimpo.length < 12 || telefoneLimpo.length > 15)
  ) {
    return '';
  }
  
  // Formata a data de yyyy-MM-dd para dd/mm/yyyy se necessário
  const dataString = typeof data === 'string' ? data : '';
  const dataFormatada = dataString.includes('-')
    ? dataString.split('-').reverse().join('/')
    : dataString;

  let texto = '';

  // Centraliza as mensagens de acordo com a tela que chamou
  if (tipoFluxo === 'admin') {
    // Texto que o Admin envia PARA o cliente
    texto = `Olá, ${nomeCliente || 'Cliente'}! 👋\n\n` +
            `O agendamento na *${nomeEmpresa}* foi realizado com sucesso! 🎉\n\n` + 
            `💇‍♂️ *Serviço:* ${servico}\n` + 
            `👤 *Profissional:* ${profissional}\n` + 
            `📆 *Data:* ${dataFormatada}\n` + 
            `⏰ *Horário:* ${horario}\n\n` + 
            `Te esperamos lá!`;
  } else if (tipoFluxo === 'reminder') {
    texto = `Olá, ${nomeCliente || 'Cliente'}! 👋\n\n` +
            `Este é um lembrete do seu agendamento na *${nomeEmpresa}*:\n\n` +
            `💇‍♂️ *Serviço:* ${servico}\n` +
            `👤 *Profissional:* ${profissional}\n` +
            `📆 *Data:* ${dataFormatada}\n` +
            `⏰ *Horário:* ${horario}\n\n` +
            `Te esperamos lá!`;
  } else if (tipoFluxo === 'payment') {
    let checkout;
    try {
      checkout = new URL(checkoutUrl);
    } catch {
      return '';
    }
    if (checkout.protocol !== 'https:') return '';

    const numericPaymentAmount = Number(paymentAmount);
    const amountLabel = Number.isFinite(numericPaymentAmount) && numericPaymentAmount > 0
      ? new Intl.NumberFormat('pt-BR', {
          style: 'currency',
          currency: 'BRL'
        }).format(numericPaymentAmount)
      : '';
    texto = `Olá, ${nomeCliente || 'Cliente'}! 👋\n\n` +
            `Segue o link para pagamento do seu agendamento na *${nomeEmpresa}*:\n\n` +
            `💇‍♂️ *Serviço:* ${servico}\n` +
            `📆 *Data:* ${dataFormatada}\n` +
            `⏰ *Horário:* ${horario}\n` +
            (amountLabel ? `💰 *Valor:* ${amountLabel}\n\n` : '\n') +
            `Pague com segurança pela InfinitePay: ${checkout.toString()}\n\n` +
            `Após o pagamento, avise-nos para confirmarmos por aqui.`;
  } else {
    // Texto que o próprio Cliente envia para SI MESMO salvar
    texto = `📅 *Meu Agendamento Confirmado!* 📅\n\n` + 
            `Olá! Meu agendamento na *${nomeEmpresa}* foi concluído:\n\n` + 
            `💇‍♂️ *Serviço:* ${servico}\n` + 
            `👤 *Profissional:* ${profissional}\n` + 
            `📆 *Data:* ${dataFormatada}\n` + 
            `⏰ *Horário:* ${horario}\n\n` + 
            `_Salvo automaticamente via sistema de agendamento._`;
  }

  const textoCodificado = encodeURIComponent(texto);
  
  return `https://wa.me/${telefoneLimpo}?text=${textoCodificado}`;
}
