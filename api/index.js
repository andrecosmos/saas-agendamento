import express from 'express';
import { connectToDatabase } from './_config/database.js';
import {
  checkInfinitePayPayment,
  createInfinitePayCheckout
} from './_services/infinitePay.js';

import { Company } from './_models/Company.js';
import { Appointment } from './_models/Appointment.js';
import { Service } from './_models/Service.js';
import { Staff } from './_models/Staff.js';
import { User } from './_models/User.js';


import cors from 'cors';
import crypto from 'crypto';
import { Buffer } from 'node:buffer';
import bcrypt from 'bcryptjs';
import process from 'node:process';
import {
  authenticate,
  authenticateIfPresent,
  createAccessToken,
  requireAdmin,
  requireCompanyScope,
  requireCustomer
} from './_middleware/auth.js';

import mongoose from 'mongoose'; // 🌟 Correção para ES Modules ("type": "module")
import {
  formatBusinessTime,
  getBusinessDayBounds,
  toBusinessDateTimeIso
} from '../shared/dateTime.js';


const app = express();
app.use(cors()); // Libera o acesso para o seu frontend local se conectar
app.use(express.json())

// Middleware de conexão direta com o banco de dados
app.use(async (req, res, next) => {
  try {
    await connectToDatabase();
    next();
  } catch (error) {
    return res.status(500).json({ error: 'Erro de banco: ' + error.message });
  }
});


// Função para transformar a senha em uma hash segura baseada em SHA-256
function gerarSenhaCriptografada(senhaTextoPuro) {
  if (!senhaTextoPuro) return '';
  return crypto.createHash('sha256').update(senhaTextoPuro).digest('hex');
}

async function hashPassword(password) {
  return bcrypt.hash(password, 12);
}

async function verifyAndUpgradePassword(user, password) {
  const storedPassword = user.senha || '';

  if (/^\$2[aby]\$/.test(storedPassword)) {
    return bcrypt.compare(password, storedPassword);
  }

  const legacyHash = gerarSenhaCriptografada(password);
  const providedBuffer = Buffer.from(legacyHash);
  const storedBuffer = Buffer.from(storedPassword);
  const matches = providedBuffer.length === storedBuffer.length &&
    crypto.timingSafeEqual(providedBuffer, storedBuffer);

  if (!matches) return false;

  const upgradedHash = await hashPassword(password);
  await User.updateOne({ _id: user._id }, { $set: { senha: upgradedHash } });
  return true;
}





function generateSlug(text) {
  return text.toString().toLowerCase().trim().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 -]/g, '')
    .replace(/\s+/g, '-').replace(/-+/g, '-');
}

const appointmentStartTimes = [
  '08:00', '08:30', '09:00', '09:30', '10:00', '10:30',
  '11:00', '11:30', '13:00', '13:30', '14:00', '14:30',
  '15:00', '15:30', '16:00', '16:30', '17:00', '17:30'
];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeServiceIds(serviceIds, serviceId) {
  const requestedIds = serviceIds ?? serviceId;
  const values = Array.isArray(requestedIds)
    ? requestedIds
    : typeof requestedIds === 'string'
      ? requestedIds.split(',')
      : [];

  return values.map((id) => (typeof id === 'string' ? id.trim() : String(id)).toLowerCase());
}

function getBusinessDate(value) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(value);
  const dateParts = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));

  return `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
}

function getPublicAppUrl() {
  const configuredUrl = process.env.PUBLIC_APP_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null);

  if (!configuredUrl) {
    throw new Error('PUBLIC_APP_URL ausente. Configure a origem HTTPS pública da aplicação para retornar do checkout.');
  }

  let appUrl;
  try {
    appUrl = new URL(configuredUrl);
  } catch { 
    throw new Error('PUBLIC_APP_URL inválida. Informe apenas a origem HTTPS pública, sem caminho.');
  }
  if (appUrl.protocol !== 'https:') {
    throw new Error('PUBLIC_APP_URL deve ser HTTPS e acessível publicamente para o checkout.');
  }

  return appUrl.origin;
}

function getCompanyResponse(company) {
  const companyData = company.toObject ? company.toObject() : { ...company };
  const settings = companyData.settings || {};
  companyData.isBookingOpen = companyData.isBookingOpen !== false;
  companyData.settings = {
    infinitePayApiKeyConfigured: Boolean(settings.infinitePayApiKey),
    infinitePayHandleConfigured: Boolean(settings.infinitePayHandle)
  };
  return companyData;
}

function activeAppointmentFilter(now = new Date()) {
  return {
    status: { $ne: 'canceled' },
    $or: [
      { status: { $ne: 'pending' } },
      { paymentStatus: 'paid' },
      { paymentExpiresAt: { $exists: false } },
      { paymentExpiresAt: null },
      { paymentExpiresAt: { $gt: now } }
    ]
  };
}

// ==========================================
// ROTAS: COMPANIES & CUSTOMERS
// ==========================================
app.post('/api/companies/create', async (req, res) => {
  try {
    const { name, email, phone } = req.body;
    if (!name || !email || !phone) return res.status(400).json({ error: 'Campos ausentes.' });
    const slug = generateSlug(name);
    const companyExists = await Company.findOne({ $or: [{ email }, { slug }] });
    if (companyExists) return res.status(400).json({ error: 'Empresa já existe.' });
    const newCompany = await Company.create({ name, slug, email, phone, planStatus: 'trial' });
    return res.status(201).json({ success: true, data: newCompany });
  } catch (e) { return res.status(500).json({ error: e.message }); }
});

app.get('/api/companies/get-by-slug', async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const { slug } = req.query;
    if (!slug) return res.status(400).json({ error: 'Slug obrigatório.' });
    const company = await Company.findOne({ slug })
      .select('+settings.infinitePayApiKey')
      .lean();
    if (!company) return res.status(404).json({ error: 'Não encontrado.' });
    return res.status(200).json({
      success: true,
      company: getCompanyResponse(company)
    });
  } catch (e) { return res.status(500).json({ error: e.message }); }
});


// Rota para atualizar informações das empresas (Versão com Banner e Logo)
app.patch('/api/companies/update', authenticate, requireAdmin, requireCompanyScope, async (req, res) => {
  try {
    // 1. Incluímos bannerUrl e logoUrl na desestruturação do corpo da requisição
    const { 
      name, 
      phone, 
      isBookingOpen,
      infinitePayApiKey,
      clearInfinitePayApiKey,
      infinitePayHandle,
      clearInfinitePayHandle,
      bannerUrl,
      logoUrl
    } = req.body;
    
    const companyId = req.auth.companyId;

    const updateData = {};
    if (name) updateData.name = name;
    if (phone) updateData.phone = phone;
    if (isBookingOpen !== undefined) {
      if (typeof isBookingOpen !== 'boolean') {
        return res.status(400).json({ error: 'O status da agenda deve ser verdadeiro ou falso.' });
      }
      updateData.isBookingOpen = isBookingOpen;
    }

    // --- NOVAS VALIDAÇÕES PARA AS IMAGENS ---
    // Validamos se são strings legítimas antes de salvar para evitar sujeira no banco
    if (bannerUrl !== undefined) {
      if (typeof bannerUrl !== 'string' || !bannerUrl.trim()) {
        return res.status(400).json({ error: 'A URL do banner informada é inválida.' });
      }
      updateData.bannerUrl = bannerUrl.trim();
    }

    if (logoUrl !== undefined) {
      if (typeof logoUrl !== 'string' || !logoUrl.trim()) {
        return res.status(400).json({ error: 'A URL da logo informada é inválida.' });
      }
      updateData.logoUrl = logoUrl.trim();
    }
    // ----------------------------------------

    if (clearInfinitePayApiKey !== undefined && typeof clearInfinitePayApiKey !== 'boolean') {
      return res.status(400).json({ error: 'A opção de remover a API Key da InfinitePay é inválida.' });
    }
    if (clearInfinitePayHandle !== undefined && typeof clearInfinitePayHandle !== 'boolean') {
      return res.status(400).json({ error: 'A opção de remover a InfiniteTag é inválida.' });
    }
    if (clearInfinitePayApiKey && infinitePayApiKey !== undefined) {
      return res.status(400).json({ error: 'Informe uma nova API Key ou solicite a remoção, não ambos.' });
    }
    if (clearInfinitePayHandle && infinitePayHandle !== undefined) {
      return res.status(400).json({ error: 'Informe uma nova InfiniteTag ou solicite a remoção, não ambos.' });
    }
    if (infinitePayApiKey !== undefined) {
      if (
        typeof infinitePayApiKey !== 'string' ||
        !infinitePayApiKey.trim() ||
        infinitePayApiKey.trim().length > 1000
      ) {
        return res.status(400).json({ error: 'A API Key da InfinitePay informada é inválida.' });
      }
      updateData['settings.infinitePayApiKey'] = infinitePayApiKey.trim();
    } else if (clearInfinitePayApiKey) {
      updateData['settings.infinitePayApiKey'] = null;
    }
    if (infinitePayHandle !== undefined) {
      const normalizedHandle = typeof infinitePayHandle === 'string'
        ? infinitePayHandle.trim().replace(/^\$/, '')
        : '';
      if (!normalizedHandle || normalizedHandle.length > 100) {
        return res.status(400).json({ error: 'A InfiniteTag informada é inválida.' });
      }
      updateData['settings.infinitePayHandle'] = normalizedHandle;
    } else if (clearInfinitePayHandle) {
      updateData['settings.infinitePayHandle'] = null;
    }

    if (Object.keys(updateData).length === 0) {
      return res.status(400).json({ error: 'Nenhum campo para atualizar.' });
    }

    // O findByIdAndUpdate já vai aplicar as novas URLs se elas existirem no updateData
    await Company.findByIdAndUpdate(companyId, updateData, { returnDocument: 'after' });
    
    const company = await Company.findById(companyId)
      .select('+settings.infinitePayApiKey');
    if (!company) return res.status(404).json({ error: 'Empresa não encontrada.' });

    return res.status(200).json({
      success: true,
      company: getCompanyResponse(company)
    });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});


// ==========================================
// ROTA: CADASTRAR CLIENTE PELO PAINEL ADMIN
// ==========================================

app.post('/api/customers/create', authenticate, requireAdmin, requireCompanyScope, async (req, res) => {
  try {
    const { nome, email, telefone } = req.body;
    const companyId = req.auth.companyId;

    if (!companyId || !nome || !telefone) {
      return res.status(400).json({ error: 'Campos obrigatórios ausentes.' });
    }

    if (email) {
      const clienteExiste = await User.findOne({ companyId, email });
      if (clienteExiste) {
        return res.status(400).json({ error: 'Um usuário com este e-mail já está cadastrado.' });
      }
    }

    const senhaInicial = telefone.replace(/\D/g, ''); // Ex: "11993001129"
    const senhaInicialCriptografada = await hashPassword(senhaInicial);

    // 🌟 FORÇANDO A CRIAÇÃO DE UM DOCUMENTO INSTANCIADO
    const novoClienteDoc = new User({
      companyId,
      nome,
      email: email || `${senhaInicial}@temporario.com`,
      telefone,
      senha: senhaInicialCriptografada,
      role: 'user'
    });

    // 🌟 FORÇA A GRAVAÇÃO FÍSICA NO BANCO (com await .save())
    // Se o banco rejeitar por falta de conexão, o bloco catch captura na hora!
    const clienteSalvo = await novoClienteDoc.save();

    return res.status(201).json({ 
      success: true, 
      message: 'Cliente cadastrado com sucesso!', 
      data: clienteSalvo 
    });

  } catch (e) { 
    console.error("💥 ERRO FATAL AO TENTAR PERSISTIR CLIENTE:", e);
    return res.status(500).json({ error: 'Erro ao salvar cliente: ' + e.message }); 
  }
});

app.get('/api/customers/search', authenticate, requireAdmin, requireCompanyScope, async (req, res) => {
  try {
    const companyId = req.auth.companyId;
    const searchTerm = String(req.query.q || '').trim();

    if (searchTerm.length === 1) {
      return res.status(200).json({ success: true, customers: [] });
    }

    const searchFilter = searchTerm
      ? {
          $or: ['nome', 'email', 'telefone'].map((field) => ({
            [field]: { $regex: escapeRegExp(searchTerm), $options: 'i' }
          }))
        }
      : {};

    const customers = await User.find({
      companyId,
      role: 'user',
      ...searchFilter
    })
      .select('_id nome email telefone')
      .sort({ nome: 1 })
      .limit(20)
      .lean();

    return res.status(200).json({ success: true, customers });
  } catch (e) {
    console.error('Erro ao buscar clientes da empresa:', e);
    return res.status(500).json({ error: 'Não foi possível buscar os clientes.' });
  }
});


// ==========================================
// ROTAS: APPOINTMENTS (LISTAGEM FILTRADA POR DATA CORRIGIDA)
// ==========================================
app.get('/api/appointments/list', authenticate, requireAdmin, requireCompanyScope, async (req, res) => {
  try {
    const { date } = req.query;
    const companyId = req.auth.companyId;

    let queryFilter = { companyId };

    // Correção do filtro de data e fuso horário
    if (date) {
      const { start, endExclusive } = getBusinessDayBounds(date);
      queryFilter.startTime = {
        $gte: start,
        $lt: endExclusive
      };
    }

    const appointments = await Appointment.find(queryFilter)
      .populate({
        path: 'customerId',
        model: User // Força o Mongoose a ler a tabela unificada de 'usuarios'
      })
      .populate('serviceId')
      .populate('serviceIds')
      .populate('professionalId')
      .lean();

    return res.status(200).json({
      success: true,
      data: appointments
    });
  } catch (e) { 
    console.error("Erro ao listar agendamentos por data:", e);
    return res.status(500).json({ error: e.message }); 
  }
});



// ==========================================
// ROTAS: APPOINTMENTS (SLOTS DA PÁGINA AGENDAR)
// ==========================================
app.get('/api/appointments/available-slots', authenticateIfPresent, async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const { companyId, professionalId, serviceId, serviceIds, date } = req.query;
    const requestedServiceIds = normalizeServiceIds(serviceIds, serviceId);

    if (
      !mongoose.isValidObjectId(companyId) ||
      !mongoose.isValidObjectId(professionalId) ||
      !requestedServiceIds.length ||
      requestedServiceIds.some((id) => !mongoose.isValidObjectId(id)) ||
      new Set(requestedServiceIds).size !== requestedServiceIds.length ||
      !date
    ) {
      return res.status(400).json({ error: 'Empresa, profissional, serviços e data válidos são obrigatórios.' });
    }

    const company = await Company.findById(companyId).select('isBookingOpen').lean();
    if (!company) {
      return res.status(404).json({ error: 'Empresa não encontrada.' });
    }
    const canBookForClosedAgenda = req.auth?.role === 'admin' &&
      req.auth.companyId === String(company._id);
    if (company.isBookingOpen === false && !canBookForClosedAgenda) {
      return res.status(200).json({
        success: true,
        isBookingOpen: false,
        availableSlots: []
      });
    }

    const [services, professional] = await Promise.all([
      Service.find({ _id: { $in: requestedServiceIds }, companyId, isActive: true }).lean(),
      Staff.findOne({ _id: professionalId, companyId, isActive: true }).lean()
    ]);

    if (services.length !== requestedServiceIds.length || !professional) {
      return res.status(404).json({ error: 'Um ou mais serviços ou o profissional não foram encontrados para esta empresa.' });
    }

    const orderedServices = requestedServiceIds.map((id) =>
      services.find((service) => String(service._id) === id)
    );
    const durationInMinutes = orderedServices.reduce(
      (total, service) => total + Number(service.durationInMinutes),
      0
    );
    if (!Number.isFinite(durationInMinutes) || orderedServices.some((service) =>
      !Number.isFinite(Number(service.durationInMinutes)) || Number(service.durationInMinutes) <= 0
    )) {
      return res.status(400).json({ error: 'A duração de um ou mais serviços é inválida.' });
    }

    const { start, endExclusive } = getBusinessDayBounds(date);
    const closingTime = new Date(toBusinessDateTimeIso(date, '18:00'));

    const existingAppointments = await Appointment.find({
      companyId,
      professionalId,
      ...activeAppointmentFilter(),
      startTime: { $lt: endExclusive },
      endTime: { $gt: start }
    }).lean();

    const slotsFormatted = appointmentStartTimes
      .map((time) => {
        const slotStart = new Date(toBusinessDateTimeIso(date, time));
        const slotEnd = new Date(slotStart.getTime() + durationInMinutes * 60000);
        const isOccupied = existingAppointments.some((appointment) =>
          slotStart < new Date(appointment.endTime) &&
          slotEnd > new Date(appointment.startTime)
        );

        return {
          time,
          dateTimeIso: slotStart.toISOString(),
          isAvailable: !isOccupied && slotStart > new Date() && slotEnd <= closingTime
        };
      })
      .filter((slot) => slot.isAvailable)
      .map(({ time, dateTimeIso }) => ({ time, dateTimeIso }));

    return res.status(200).json({
      success: true,
      isBookingOpen: company.isBookingOpen !== false,
      availableSlots: slotsFormatted
    });
  } catch (e) {
    if (e instanceof RangeError) {
      return res.status(400).json({ error: 'Data inválida.' });
    }
    console.error('Erro ao consultar horários disponíveis:', e);
    return res.status(500).json({ error: 'Não foi possível consultar os horários disponíveis.' });
  }
});


//Rota de Criação de Agendamento
app.post('/api/appointments/create', authenticate, requireCompanyScope, async (req, res) => {
  try {
    const { companyId, customerId, professionalId, serviceId, serviceIds, startTime } = req.body;
    const requestedServiceIds = normalizeServiceIds(serviceIds, serviceId);

    if (
      !mongoose.isValidObjectId(companyId) ||
      !mongoose.isValidObjectId(customerId) ||
      !mongoose.isValidObjectId(professionalId) ||
      !requestedServiceIds.length ||
      requestedServiceIds.some((id) => !mongoose.isValidObjectId(id)) ||
      new Set(requestedServiceIds).size !== requestedServiceIds.length ||
      !startTime
    ) {
      return res.status(400).json({ error: 'Campos obrigatórios ausentes para o agendamento.' });
    }

    if (!['admin', 'user'].includes(req.auth.role)) {
      return res.status(403).json({ error: 'Acesso ao agendamento negado.' });
    }

    if (req.auth.role === 'user' && customerId !== req.auth.userId) {
      return res.status(403).json({ error: 'Clientes só podem criar agendamentos para si mesmos.' });
    }

    const companyPromise = req.auth.role === 'user'
      ? Company.findById(companyId)
        .select('+settings.infinitePayApiKey settings.infinitePayHandle isBookingOpen name slug')
        .lean()
      : Promise.resolve(null);
    const [company, customer, services, professional] = await Promise.all([
      companyPromise,
      User.findOne({ _id: customerId, companyId, role: 'user' }).select('_id email nome').lean(),
      Service.find({ _id: { $in: requestedServiceIds }, companyId, isActive: true }).lean(),
      Staff.findOne({ _id: professionalId, companyId, isActive: true }).select('_id').lean()
    ]);

    if (req.auth.role === 'user' && !company) {
      return res.status(404).json({ error: 'Empresa não encontrada.' });
    }
    if (req.auth.role === 'user' && company.isBookingOpen === false) {
      return res.status(409).json({ error: 'A agenda está temporariamente fechada para novos agendamentos.' });
    }
    if (!customer) {
      return res.status(404).json({ error: 'Cliente não encontrado para esta empresa.' });
    }
    if (services.length !== requestedServiceIds.length) {
      return res.status(404).json({ error: 'Um ou mais serviços não foram encontrados ou estão inativos para esta empresa.' });
    }
    if (!professional) {
      return res.status(404).json({ error: 'Profissional não encontrado ou inativo para esta empresa.' });
    }

    let checkoutConfiguration = null;
    let checkoutUnavailableReason = '';
    if (
      req.auth.role === 'user' &&
      (company.settings?.infinitePayApiKey || company.settings?.infinitePayHandle)
    ) {
      try {
        checkoutConfiguration = {
          apiKey: company.settings.infinitePayApiKey,
          handle: company.settings.infinitePayHandle,
          companyName: company.name,
          companySlug: company.slug,
          publicAppUrl: getPublicAppUrl()
        };
      } catch (error) {
        checkoutUnavailableReason = error.message;
        console.warn('Checkout indisponível para este agendamento:', error.message);
      }
    }

    const orderedServices = requestedServiceIds.map((id) =>
      services.find((service) => String(service._id) === id)
    );
    const start = new Date(startTime);
    const durationInMinutes = orderedServices.reduce(
      (total, service) => total + Number(service.durationInMinutes),
      0
    );
    const paymentAmount = orderedServices.reduce(
      (total, service) => total + Math.round(Number(service.price) * 100),
      0
    ) / 100;
    if (
      Number.isNaN(start.getTime()) ||
      !Number.isFinite(durationInMinutes) ||
      orderedServices.some((service) =>
        !Number.isFinite(Number(service.durationInMinutes)) || Number(service.durationInMinutes) <= 0
      ) ||
      (req.auth.role === 'user' && (
        !Number.isFinite(paymentAmount) ||
        paymentAmount <= 0 ||
        orderedServices.some((service) => !Number.isFinite(Number(service.price)) || Number(service.price) <= 0)
      ))
    ) {
      return res.status(400).json({ error: 'Data, horário, duração ou preço do serviço inválidos.' });
    }

    const businessDate = getBusinessDate(start);
    const businessTime = formatBusinessTime(start);
    if (
      !appointmentStartTimes.includes(businessTime) ||
      start.getUTCSeconds() !== 0 ||
      start.getUTCMilliseconds() !== 0
    ) {
      return res.status(400).json({ error: 'O horário solicitado não está disponível para agendamento.' });
    }

    const { start: dayStart } = getBusinessDayBounds(businessDate);
    const end = new Date(start.getTime() + durationInMinutes * 60000);
    const closingTime = new Date(toBusinessDateTimeIso(businessDate, '18:00'));

    if (start < dayStart || end > closingTime) {
      return res.status(400).json({ error: 'O serviço ultrapassa o horário de atendimento.' });
    }

    const bookingLockToken = crypto.randomUUID();
    const lockTime = new Date();
    const lockExpiresAt = new Date(lockTime.getTime() + 60_000);
    const lockedProfessional = await Staff.findOneAndUpdate(
      {
        _id: professionalId,
        companyId,
        isActive: true,
        $or: [
          { bookingLockUntil: { $exists: false } },
          { bookingLockUntil: { $lte: lockTime } }
        ]
      },
      {
        $set: {
          bookingLockToken,
          bookingLockUntil: lockExpiresAt
        }
      },
      { returnDocument: 'after' }
    ).select('+bookingLockToken').lean();

    if (!lockedProfessional) {
      return res.status(409).json({ error: 'Este profissional está confirmando outro agendamento. Tente novamente.' });
    }

    let newAppointment;
    let hasOverlap = false;

    try {
      if (req.auth.role === 'user') {
        const bookingCompany = await Company.exists({
          _id: companyId,
          isBookingOpen: { $ne: false }
        });
        if (!bookingCompany) {
          return res.status(409).json({ error: 'A agenda está temporariamente fechada para novos agendamentos.' });
        }
      }

      hasOverlap = Boolean(await Appointment.exists({
        companyId,
        professionalId,
        ...activeAppointmentFilter(lockTime),
        startTime: { $lt: end },
        endTime: { $gt: start }
      }));

      if (!hasOverlap) {
        newAppointment = await Appointment.create({
          companyId,
          customerId,
          professionalId,
          serviceId: orderedServices[0]._id,
          serviceIds: orderedServices.map((service) => service._id),
          startTime: start,
          endTime: end,
          status: req.auth.role === 'user' ? 'confirmed' : 'pending',
          paymentStatus: 'unpaid',
          paymentAmount,
          paymentCurrency: 'BRL'
        });
      }
    } finally {
      await Staff.updateOne(
        { _id: professionalId, companyId, bookingLockToken },
        { $unset: { bookingLockToken: 1, bookingLockUntil: 1 } }
      );
    }

    if (hasOverlap) {
      return res.status(409).json({ error: 'Este horário acabou de ser ocupado. Escolha outro horário.' });
    }

    if (checkoutConfiguration) {
      try {
        const redirectUrl = new URL(
          `/${encodeURIComponent(checkoutConfiguration.companySlug)}`,
          checkoutConfiguration.publicAppUrl
        );
        redirectUrl.searchParams.set('checkout_return', 'success');
        const checkoutUrl = await createInfinitePayCheckout({
          apiKey: checkoutConfiguration.apiKey,
          handle: checkoutConfiguration.handle,
          items: orderedServices.map((service) => ({
            quantity: 1,
            price: Math.round(Number(service.price) * 100),
            description: `${service.name} - ${checkoutConfiguration.companyName}`
          })),
          orderNsu: String(newAppointment._id),
          redirectUrl: redirectUrl.toString()
        });

        const updateResult = await Appointment.updateOne(
          { _id: newAppointment._id, companyId },
          {
            $set: {
              gatewayOrderNsu: String(newAppointment._id),
              gatewayCheckoutUrl: checkoutUrl
            }
          }
        );
        if (updateResult.modifiedCount !== 1) {
          throw new Error('Não foi possível salvar o link de checkout do agendamento.');
        }

        return res.status(201).json({
          success: true,
          message: 'Agendamento confirmado. Você pode pagar pela InfinitePay ou no estabelecimento.',
          checkoutUrl,
          data: newAppointment
        });
      } catch (error) {
        checkoutUnavailableReason = error.message;
        console.error(`Falha ao criar checkout InfinitePay para o agendamento ${newAppointment._id}: ${error.message}`);
      }
    }

    return res.status(201).json({
      success: true,
      message: checkoutUnavailableReason
        ? 'Agendamento confirmado, mas não foi possível disponibilizar o checkout InfinitePay. O pagamento deverá ser feito no estabelecimento.'
        : req.auth.role === 'user'
          ? 'Agendamento confirmado. O pagamento poderá ser feito no estabelecimento.'
          : 'Agendamento realizado com sucesso!',
      data: newAppointment
    });
  } catch (e) { 
    console.error("Erro ao criar agendamento:", e);
    if (e instanceof RangeError) {
      return res.status(400).json({ error: 'Data ou horário inválido.' });
    }
    return res.status(500).json({ error: e.message }); 
  }
});


// ==========================================
// ROTAS: UPDATE STATUS (PATCH - EXATAMENTE COMO SEU SERVICE ACESSA)
// ==========================================
app.patch('/api/appointments/update-status', authenticate, requireAdmin, requireCompanyScope, async (req, res) => {
  try {
    const { appointmentId, status } = req.body;
    if (!appointmentId || !status) return res.status(400).json({ error: 'Campos ausentes.' });
    if (!['pending', 'completed', 'canceled'].includes(status)) {
      return res.status(400).json({ error: 'Status inválido.' });
    }

    const updated = await Appointment.findOneAndUpdate(
      { _id: appointmentId, companyId: req.auth.companyId },
      { status },
      { returnDocument: 'after', runValidators: true }
    );
    if (!updated) return res.status(404).json({ error: 'Não encontrado.' });
    return res.status(200).json({ success: true, data: updated });
  } catch (e) { return res.status(500).json({ error: e.message }); }
});


app.post('/api/appointments/infinitepay-link', authenticate, requireAdmin, requireCompanyScope, async (req, res) => {
  try {
    const { appointmentId } = req.body;
    if (!mongoose.isValidObjectId(appointmentId)) {
      return res.status(400).json({ error: 'Agendamento inválido.' });
    }

    const appointment = await Appointment.findOne({
      _id: appointmentId,
      companyId: req.auth.companyId
    })
      .populate('serviceId')
      .populate('serviceIds');
    if (!appointment) {
      return res.status(404).json({ error: 'Agendamento não encontrado.' });
    }
    if (appointment.status === 'canceled' || appointment.paymentStatus === 'paid') {
      return res.status(409).json({ error: 'Este agendamento não aceita um novo link de pagamento.' });
    }
    if (appointment.gatewayCheckoutUrl) {
      return res.status(200).json({
        success: true,
        checkoutUrl: appointment.gatewayCheckoutUrl,
        reused: true
      });
    }

    const company = await Company.findById(req.auth.companyId)
      .select('+settings.infinitePayApiKey settings.infinitePayHandle name')
      .lean();
    if (!company) {
      return res.status(404).json({ error: 'Empresa não encontrada.' });
    }
    if (!company.settings?.infinitePayApiKey && !company.settings?.infinitePayHandle) {
      return res.status(503).json({ error: 'A integração da InfinitePay não está configurada.' });
    }

    const serviceRecords = appointment.serviceIds?.length
      ? appointment.serviceIds
      : [appointment.serviceId].filter(Boolean);
    const paymentAmount = appointment.paymentAmount == null
      ? serviceRecords.reduce((total, service) => total + Number(service.price || 0), 0)
      : Number(appointment.paymentAmount);
    const amountInCents = Math.round(paymentAmount * 100);
    if (
      appointment.paymentCurrency !== 'BRL' ||
      !Number.isSafeInteger(amountInCents) ||
      amountInCents <= 0
    ) {
      return res.status(400).json({ error: 'O agendamento não possui um valor válido para o checkout.' });
    }

    const serviceNames = serviceRecords.map((service) => service.name).filter(Boolean);
    const orderNsu = String(appointment._id);
    const description = [
      serviceNames.length ? serviceNames.join(', ') : `Agendamento - ${company.name}`,
      `${getBusinessDate(appointment.startTime)} às ${formatBusinessTime(appointment.startTime)}`
    ].join(' - ');
    let checkoutUrl;
    try {
      checkoutUrl = await createInfinitePayCheckout({
        apiKey: company.settings.infinitePayApiKey,
        handle: company.settings.infinitePayHandle,
        items: [{
          quantity: 1,
          price: amountInCents,
          description
        }],
        orderNsu
      });
    } catch (error) {
      console.error(`Falha ao gerar link InfinitePay para ${appointment._id}:`, error);
      return res.status(502).json({ error: 'Não foi possível gerar o link InfinitePay agora.' });
    }

    const updateResult = await Appointment.updateOne(
      {
        _id: appointment._id,
        companyId: req.auth.companyId,
        status: { $ne: 'canceled' },
        paymentStatus: { $ne: 'paid' },
        gatewayCheckoutUrl: { $in: [null, ''] }
      },
      {
        $set: {
          gatewayOrderNsu: orderNsu,
          gatewayCheckoutUrl: checkoutUrl,
          paymentAmount
        }
      }
    );
    if (updateResult.modifiedCount !== 1) {
      const currentAppointment = await Appointment.findOne({
        _id: appointment._id,
        companyId: req.auth.companyId,
        status: { $ne: 'canceled' },
        paymentStatus: { $ne: 'paid' }
      }).select('gatewayCheckoutUrl').lean();
      if (currentAppointment?.gatewayCheckoutUrl) {
        return res.status(200).json({
          success: true,
          checkoutUrl: currentAppointment.gatewayCheckoutUrl,
          reused: true
        });
      }
      return res.status(409).json({ error: 'O estado do agendamento mudou ao gerar o checkout.' });
    }

    return res.status(201).json({ success: true, checkoutUrl, reused: false });
  } catch (error) {
    console.error('Erro ao processar link InfinitePay para o agendamento:', error);
    return res.status(500).json({ error: 'Erro interno ao processar o link InfinitePay.' });
  }
});

// Rota para registrar pagamento confirmado pelo administrador
app.patch('/api/appointments/record-payment', authenticate, requireAdmin, requireCompanyScope, async (req, res) => {
  try {
    const { appointmentId, method } = req.body;
    const allowedMethods = ['infinitepay', 'pix', 'cash', 'card'];
    if (!mongoose.isValidObjectId(appointmentId) || !allowedMethods.includes(method)) {
      return res.status(400).json({ error: 'Agendamento ou método de pagamento inválido.' });
    }

    const appointment = await Appointment.findOne({
      _id: appointmentId,
      companyId: req.auth.companyId,
      status: { $in: ['pending', 'confirmed', 'completed'] },
      paymentStatus: { $ne: 'paid' }
    }).populate('serviceId');

    if (!appointment) {
      const existingAppointment = await Appointment.exists({
        _id: appointmentId,
        companyId: req.auth.companyId
      });
      return existingAppointment
        ? res.status(409).json({ error: 'Este agendamento já foi pago ou não aceita registro de pagamento.' })
        : res.status(404).json({ error: 'Agendamento não encontrado.' });
    }

    const receivedAmount = Number(appointment.paymentAmount ?? appointment.serviceId?.price);
    if (!Number.isFinite(receivedAmount) || receivedAmount <= 0) {
      return res.status(400).json({ error: 'O agendamento não possui um valor válido para registrar.' });
    }

    const updatedAppointment = await Appointment.findOneAndUpdate(
      {
        _id: appointmentId,
        companyId: req.auth.companyId,
        status: { $in: ['pending', 'confirmed', 'completed'] },
        paymentStatus: { $ne: 'paid' }
      },
      {
        $set: {
          paymentStatus: 'paid',
          paymentMethod: method,
          paymentReceivedAt: new Date(),
          paymentReceivedAmount: receivedAmount,
          paymentAmount: receivedAmount,
          paymentCurrency: 'BRL'
        }
      },
      { returnDocument: 'after', runValidators: true }
    );

    if (!updatedAppointment) {
      return res.status(409).json({ error: 'O pagamento deste agendamento já foi registrado.' });
    }

    return res.status(200).json({ success: true, data: updatedAppointment });
  } catch (error) {
    console.error('Erro ao registrar pagamento:', error);
    return res.status(500).json({ error: 'Não foi possível registrar o pagamento.' });
  }
});

app.get('/api/reports/summary', authenticate, requireAdmin, requireCompanyScope, async (req, res) => {
  try {
    const { from, to } = req.query;
    if (typeof from !== 'string' || typeof to !== 'string') {
      return res.status(400).json({ error: 'Informe as datas inicial e final do relatório.' });
    }

    let start;
    let endExclusive;
    try {
      start = getBusinessDayBounds(from).start;
      endExclusive = getBusinessDayBounds(to).endExclusive;
    } catch {
      return res.status(400).json({ error: 'O período informado é inválido.' });
    }
    if (start >= endExclusive) {
      return res.status(400).json({ error: 'A data inicial deve ser anterior ou igual à data final.' });
    }

    const companyId = new mongoose.Types.ObjectId(req.auth.companyId);
    const reportNow = new Date();
    const [appointmentCounts, receivedPayments] = await Promise.all([
      Appointment.aggregate([
        { $match: { companyId, createdAt: { $gte: start, $lt: endExclusive } } },
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
            attendanceEligible: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $in: ['$status', ['confirmed', 'completed']] },
                      { $lte: ['$endTime', reportNow] }
                    ]
                  },
                  1,
                  0
                ]
              }
            },
            attended: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ['$status', 'completed'] }, { $lte: ['$endTime', reportNow] }] },
                  1,
                  0
                ]
              }
            }
          }
        }
      ]),
      Appointment.aggregate([
        {
          $match: {
            companyId,
            paymentStatus: 'paid',
            $or: [
              { paymentReceivedAt: { $gte: start, $lt: endExclusive } },
              {
                paymentReceivedAt: null,
                gatewayTransactionNsu: { $exists: true, $ne: null },
                updatedAt: { $gte: start, $lt: endExclusive }
              }
            ]
          }
        },
        {
          $group: {
            _id: {
              $ifNull: ['$paymentMethod', 'unknown']
            },
            count: { $sum: 1 },
            amount: {
              $sum: {
                $ifNull: ['$paymentReceivedAmount', '$paymentAmount']
              }
            }
          }
        },
        { $sort: { _id: 1 } }
      ])
    ]);

    const counts = Object.fromEntries(appointmentCounts.map(({ _id, count }) => [_id, count]));
    const created = appointmentCounts.reduce((total, item) => total + item.count, 0);
    const completed = counts.completed || 0;
    const canceled = counts.canceled || 0;
    const attendanceEligible = appointmentCounts.reduce((total, item) => total + item.attendanceEligible, 0);
    const attended = appointmentCounts.reduce((total, item) => total + item.attended, 0);
    const methods = receivedPayments.map(({ _id, count, amount }) => ({
      method: _id,
      count,
      amount: Math.round(amount * 100) / 100
    }));
    const revenue = methods.reduce((total, item) => total + item.amount, 0);

    return res.status(200).json({
      success: true,
      data: {
        appointments: {
          created,
          confirmed: counts.confirmed || 0,
          completed,
          canceled,
          cancellationRate: created ? canceled / created : 0,
          attendanceRate: attendanceEligible ? attended / attendanceEligible : 0
        },
        payments: {
          receivedAmount: Math.round(revenue * 100) / 100,
          receivedCount: methods.reduce((total, item) => total + item.count, 0),
          byMethod: methods
        },
        period: { from, to }
      }
    });
  } catch (error) {
    console.error('Erro ao gerar relatório administrativo:', error);
    return res.status(500).json({ error: 'Não foi possível gerar o relatório.' });
  }
});

// ==========================================
// ROTAS: STAFF & SERVICES
// ==========================================
app.get('/api/staff/list-by-company', async (req, res) => {
  try {
    const { companyId } = req.query;
    const staffList = await Staff.find({ companyId, isActive: true }).populate('specialties');
    return res.status(200).json({ success: true, staff: staffList });
  } catch { return res.status(200).json({ staff: [] }); }
});


// ==========================================
// ROTA: LISTAR SERVIÇOS POR EMPRESA
// ==========================================
app.get('/api/services/list-by-company', async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const { companyId } = req.query;

    if (!companyId) {
      return res.status(400).json({ error: 'companyId é obrigatório.' });
    }

    // Busca apenas os serviços ativos vinculados àquela empresa
    const servicesList = await Service.find({ companyId, isActive: true }).lean();

    return res.status(200).json({
      success: true,
      services: servicesList
    });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});


app.post('/api/services/create', authenticate, requireAdmin, requireCompanyScope, async (req, res) => {
  try {
    // 1. Desestruturamos a imageUrl enviada pelo Front-end
    const { name, description, durationInMinutes, price, imageUrl } = req.body;
    const companyId = req.auth.companyId;
    
    if (!name || !durationInMinutes) {
      return res.status(400).json({ error: 'Empresa, nome e duração são obrigatórios.' });
    }

    // --- NOVA VALIDAÇÃO PARA A IMAGEM DO SERVIÇO ---
    let validatedImageUrl = null;
    if (imageUrl !== undefined && imageUrl !== null) {
      if (typeof imageUrl !== 'string' || !imageUrl.trim()) {
        return res.status(400).json({ error: 'A URL da imagem informada é inválida.' });
      }
      validatedImageUrl = imageUrl.trim();
    }
    // -----------------------------------------------

    const newService = await Service.create({
      companyId,
      name,
      description: description || '',
      durationInMinutes: parseInt(durationInMinutes, 10),
      price: parseFloat(price) || 0,
      isActive: true,
      imageUrl: validatedImageUrl // 2. Salvamos a URL da foto recebida
    });

    return res.status(201).json({ success: true, data: newService });
  } catch (e) { 
    return res.status(500).json({ error: e.message }); 
  }
});


// ==========================================
// ROTA: CRIAR PROFISSIONAL (STAFF)
// ==========================================
app.post('/api/staff/create', authenticate, requireAdmin, requireCompanyScope, async (req, res) => {
  try {
    const { name, email, specialties, imageUrl } = req.body;
    const companyId = req.auth.companyId;

    if (!name) {
      return res.status(400).json({ error: 'Empresa e nome do profissional são obrigatórios.' });
    }

    if (imageUrl !== undefined && imageUrl !== null &&
      (typeof imageUrl !== 'string' || !imageUrl.trim())) {
      return res.status(400).json({ error: 'A URL da foto informada é inválida.' });
    }

    const newStaff = await Staff.create({
      companyId,
      name,
      email: email || '',
      imageUrl: typeof imageUrl === 'string' && imageUrl.trim() ? imageUrl.trim() : null,
      specialties: specialties || [], // Array de IDs de serviços cadastrados
      isActive: true
    });

    return res.status(201).json({
      success: true,
      message: 'Profissional cadastrado com sucesso!',
      data: newStaff
    });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});


// ==========================================
// ROTA DE LOGIN COM ISOLAMENTO POR EMPRESA
// ==========================================
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, companySlug } = req.body;
    const password = req.body.password || req.body.senha;

    if (!email || !password) {
      return res.status(400).json({ message: 'E-mail e senha são obrigatórios.' });
    }

    let usuario = null;
    let slugResolvido = companySlug;

    // 🌟 NOVA LÓGICA: Se NÃO vier o companySlug, é um Login Centralizado vindo da Landing Page
    if (!companySlug) {
      // Busca o usuário de forma global na tabela pelo e-mail
      usuario = await User.findOne({ email }).lean();
      
      if (!usuario) {
        return res.status(401).json({ message: 'Usuário não cadastrado no sistema.' });
      }

      // Busca a empresa associada ao ID que está gravado no cadastro do usuário encontrado
      const empresaVinc = await Company.findById(usuario.companyId);
      if (!empresaVinc) {
        return res.status(404).json({ message: 'Empresa vinculada a este usuário não foi encontrada.' });
      }
      
      // Armazena o slug da empresa que descobrimos no banco global
      slugResolvido = empresaVinc.slug;

    } else {
      // 🌟 LÓGICA ANTERIOR PRESERVADA: Login tradicional vindo de dentro de um estabelecimento (/slug/login)
      const empresa = await Company.findOne({ slug: companySlug });
      if (!empresa) {
        return res.status(404).json({ message: 'Estabelecimento não encontrado.' });
      }

      // Busca garantindo o escopo restrito da empresa
      usuario = await User.findOne({ email, companyId: empresa._id }).lean();
      if (!usuario) {
        return res.status(401).json({ message: 'Usuário não cadastrado neste estabelecimento.' });
      }
    }

    // 4. VERIFICAÇÃO DE SENHA (Igual para ambos os fluxos)
    if (!(await verifyAndUpgradePassword(usuario, password))) {
      return res.status(401).json({ message: 'E-mail ou senha incorretos.' });
    }

    const token = createAccessToken(usuario);

    return res.status(200).json({
      success: true,
      token,
      user: {
        _id: String(usuario._id),
        name: usuario.nome, // Garante compatibilidade de chaves com o front
        email: usuario.email,
        companyId: String(usuario.companyId),
        role: usuario.role,
        companySlug: slugResolvido // 🌟 Crucial para o React saber para onde redirecionar!
      }
    });

  } catch (e) {
    if (e.message.startsWith('JWT_SECRET')) {
      return res.status(500).json({ message: 'Autenticação não configurada no servidor.' });
    }
    return res.status(500).json({ message: 'Erro interno no servidor.' });
  }
});


// ==========================================
// ROTA PÚBLICA: CADASTRO DE CLIENTE (USUÁRIO COMUM)
// ==========================================
app.post('/api/auth/register', async (req, res) => {
  try {
    const { companyId, nome, email, senha, telefone } = req.body;

    if (!companyId || !nome || !email || !senha) {
      return res.status(400).json({ message: 'Empresa, nome, e-mail e senha são obrigatórios.' });
    }

    const usuarioExiste = await User.findOne({ companyId, email });
    if (usuarioExiste) {
      return res.status(400).json({ message: 'Este e-mail já está cadastrado neste estabelecimento.' });
    }

    const senhaCriptografada = await hashPassword(senha);

    const novoUsuario = await User.create({
      companyId,
      nome,
      email,
      senha: senhaCriptografada, // Salva a hash estável no banco
      telefone: telefone || '',
      role: 'user'
    });

    const token = createAccessToken(novoUsuario);

    return res.status(201).json({
      success: true,
      token,
      user: { _id: novoUsuario._id, name: novoUsuario.nome, email: novoUsuario.email, role: novoUsuario.role }
    });

  } catch (e) {
    return res.status(500).json({ message: 'Erro ao criar conta: ' + e.message });
  }
});

//Rota de Busca de Agendamentos do Cliente
app.get('/api/cliente/meus-agendamentos', authenticate, requireCustomer, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.auth.userId)) {
      return res.status(401).json({ message: 'Identidade de cliente inválida.' });
    }

    const customerObjectId = new mongoose.Types.ObjectId(req.auth.userId);

    // Busca rígida trazendo os documentos
    const agendamentos = await Appointment.find({ customerId: customerObjectId })
      .populate({ path: 'companyId', select: 'name slug phone logo', options: { strictPopulate: false } })
      .populate({ path: 'serviceId', select: 'name price durationInMinutes', options: { strictPopulate: false } })
      .populate({ path: 'serviceIds', select: 'name price durationInMinutes', options: { strictPopulate: false } })
      .populate({ path: 'professionalId', select: 'name', options: { strictPopulate: false } })
      .lean();

    

    // MARGEM DE SEGURANÇA VISUAL: Considera agendamentos de hoje inteiros como "Próximos" 
    // para evitar que o fuso horário UTC da Vercel jogue o horário atual para o passado
    const inicioDoDiaAtual = new Date();
    inicioDoDiaAtual.setHours(0, 0, 0, 0);

    const proximos = agendamentos.filter(app => app.startTime && new Date(app.startTime) >= inicioDoDiaAtual)
      .sort((a, b) => new Date(a.startTime) - new Date(b.startTime));
      
    const passados = agendamentos.filter(app => app.startTime && new Date(app.startTime) < inicioDoDiaAtual)
      .sort((a, b) => new Date(b.startTime) - new Date(a.startTime));

   

    return res.status(200).json({
      success: true,
      proximos,
      passados
    });

  } catch (error) {
    console.error("❌ ERRO NO ENDPOINT DE HISTÓRICO:", error);
    return res.status(500).json({ message: 'Erro ao processar histórico.' });
  }
});




// 🌟 2. ENDPOINT PARA CANCELAMENTO DAQUELE HORÁRIO
app.delete('/api/cliente/cancelar/:id', authenticate, requireCustomer, async (req, res) => {
  try {
    const appointmentId = req.params.id;

    const agendamento = await Appointment.findOneAndDelete({
      _id: appointmentId,
      customerId: req.auth.userId
    });

    if (!agendamento) {
      return res.status(404).json({ message: 'Agendamento não encontrado ou permissão negada.' });
    }

    return res.status(200).json({ success: true, message: 'Horário cancelado com sucesso!' });
  } catch (e) {
    return res.status(500).json({ message: 'Erro ao cancelar horário: ' + e.message });
  }
});

app.post('/api/payments/infinitepay/verify', authenticate, requireCustomer, requireCompanyScope, async (req, res) => {
  try {
    const { companyId, orderNsu, transactionNsu, slug } = req.body;
    if (
      !mongoose.isValidObjectId(companyId) ||
      !mongoose.isValidObjectId(orderNsu) ||
      typeof transactionNsu !== 'string' ||
      !transactionNsu.trim() ||
      transactionNsu.length > 200 ||
      typeof slug !== 'string' ||
      !slug.trim() ||
      slug.length > 200
    ) {
      return res.status(400).json({ error: 'Dados de retorno da InfinitePay inválidos.' });
    }

    const appointment = await Appointment.findOne({
      _id: orderNsu,
      companyId,
      customerId: req.auth.userId
    }).lean();
    if (!appointment) {
      return res.status(404).json({ error: 'Agendamento não encontrado para este cliente.' });
    }

    if (appointment.gatewayTransactionNsu) {
      if (
        appointment.gatewayTransactionNsu === transactionNsu &&
        appointment.gatewaySlug === slug
      ) {
        return res.status(200).json({ success: true, paid: true });
      }
      return res.status(409).json({ error: 'Este agendamento já está associado a outra transação.' });
    }

    if (appointment.paymentStatus === 'paid') {
      return res.status(409).json({ error: 'O pagamento deste agendamento já foi registrado.' });
    }

    if (appointment.status === 'canceled' || appointment.gatewayOrderNsu !== orderNsu) {
      return res.status(409).json({ error: 'Este checkout não pode ser confirmado para o agendamento.' });
    }

    const company = await Company.findById(companyId)
      .select('+settings.infinitePayApiKey settings.infinitePayHandle')
      .lean();
    if (!company) {
      return res.status(404).json({ error: 'Empresa não encontrada.' });
    }
    if (!company.settings?.infinitePayApiKey && !company.settings?.infinitePayHandle) {
      return res.status(503).json({ error: 'A integração da InfinitePay não está configurada.' });
    }

    const payment = await checkInfinitePayPayment({
      apiKey: company.settings.infinitePayApiKey,
      handle: company.settings.infinitePayHandle,
      orderNsu,
      transactionNsu,
      slug
    });
    if (!payment.paid) {
      return res.status(200).json({ success: true, paid: false });
    }

    const expectedAmount = Math.round(Number(appointment.paymentAmount) * 100);
    if (!Number.isSafeInteger(expectedAmount) || payment.amount !== expectedAmount) {
      console.error(`Pagamento InfinitePay não confere com o valor do agendamento ${appointment._id}.`);
      return res.status(409).json({ error: 'O valor pago não corresponde ao agendamento.' });
    }

    const updateResult = await Appointment.updateOne(
      {
        _id: appointment._id,
        companyId,
        customerId: req.auth.userId,
        status: { $ne: 'canceled' },
        paymentStatus: { $ne: 'paid' }
      },
      {
        $set: {
          paymentStatus: 'paid',
          paymentMethod: 'infinitepay',
          paymentReceivedAt: new Date(),
          paymentReceivedAmount: payment.amount / 100,
          gatewayTransactionNsu: transactionNsu,
          gatewaySlug: slug,
          gatewayCaptureMethod: payment.captureMethod
        }
      }
    );

    if (updateResult.modifiedCount !== 1) {
      const currentAppointment = await Appointment.findById(appointment._id)
        .select('paymentStatus gatewayTransactionNsu gatewaySlug')
        .lean();
      if (
        currentAppointment?.paymentStatus === 'paid' &&
        currentAppointment.gatewayTransactionNsu === transactionNsu &&
        currentAppointment.gatewaySlug === slug
      ) {
        return res.status(200).json({ success: true, paid: true });
      }
      return res.status(409).json({ error: 'O estado do agendamento mudou durante a confirmação.' });
    }

    return res.status(200).json({ success: true, paid: true });
  } catch (error) {
    console.error('Erro ao validar pagamento InfinitePay:', error.message);
    return res.status(502).json({ error: 'Não foi possível validar o pagamento agora.' });
  }
});



// Upload de imagens autenticado para logo, banner e imagem de serviço.
import { put } from '@vercel/blob';

app.post(
  '/api/upload',
  authenticate,
  requireAdmin,
  express.raw({ type: 'image/*', limit: '4mb' }),
  async (req, res) => {
    try {
      const blobToken = process.env.BLOB_READ_WRITE_TOKEN;
      if (!blobToken) {
        return res.status(500).json({ error: "Variável BLOB_READ_WRITE_TOKEN não configurada no servidor." });
      }

      const contentType = req.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
      const extensionsByType = {
        'image/jpeg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp'
      };
      const extension = extensionsByType[contentType];

      if (!extension) {
        return res.status(415).json({ error: 'Formato de imagem não suportado. Use JPEG, PNG ou WebP.' });
      }

      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({ error: "Nenhum dado de arquivo foi recebido." });
      }

      const blob = await put(
        `${req.auth.companyId}/${crypto.randomUUID()}.${extension}`,
        req.body,
        {
          access: 'public',
          token: blobToken,
          contentType
        }
      );

      return res.status(200).json({ url: blob.url });
    } catch (error) {
      console.error("Erro no upload do servidor:", error.message);
      return res.status(500).json({ error: error.message });
    }
  }
);

app.use('/api/upload', (error, req, res, next) => {
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ error: 'A imagem deve ter no máximo 4 MB.' });
  }
  return next(error);
});

export default app;
