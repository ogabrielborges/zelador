'use strict';

require('dotenv').config();
const nodemailer = require('nodemailer');

function asBool(value, fallback = false) {
  if (value == null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function smtpConfigurado() {
  return !!(process.env.SMTP_USER?.trim() && process.env.SMTP_PASS);
}

function criarTransporter() {
  const service = process.env.SMTP_SERVICE?.trim();
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS;

  if (!user || !pass) {
    return null;
  }

  if (service && !host) {
    return nodemailer.createTransport({
      service,
      auth: { user, pass }
    });
  }

  return nodemailer.createTransport({
    host: host || 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT) || 587,
    secure: asBool(process.env.SMTP_SECURE, false),
    auth: { user, pass }
  });
}

const transporter = criarTransporter();

function remetente() {
  return {
    name: process.env.SMTP_FROM_NAME || 'zelador.me',
    address: process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER
  };
}

function criarTemplateEmail({ preheader, eyebrow, titulo, descricao, ctaLabel, ctaLink, validade, aviso }) {
  return `<!DOCTYPE html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${titulo} - zelador.me</title>
  </head>
  <body style="margin:0;padding:0;background-color:#080d1c;background-image:radial-gradient(circle at top right, rgba(91,106,245,0.28), transparent 32%),radial-gradient(circle at bottom left, rgba(52,216,99,0.14), transparent 28%),linear-gradient(160deg, #080c1e 0%, #0b1025 45%, #0d1230 75%, #080c1a 100%);font-family:'DM Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#e8ecf8;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
      ${preheader}
    </div>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;">
      <tr>
        <td align="center" style="padding:32px 16px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:640px;border-collapse:collapse;">
            <tr>
              <td style="padding:0 0 16px 0;">
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">
                  <tr>
                    <td style="width:38px;height:38px;border-radius:12px;background:#11183a;border:1px solid rgba(255,255,255,0.12);text-align:center;font-size:18px;font-weight:700;color:#dce6ff;">
                      z
                    </td>
                    <td style="padding-left:12px;">
                      <div style="font-size:18px;font-weight:700;letter-spacing:-0.02em;color:#dce6ff;">zelador.me</div>
                      <div style="font-size:12px;line-height:18px;color:rgba(160,175,220,0.82);">Monitoramento com visual claro e alertas objetivos</div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <tr>
              <td style="background:linear-gradient(135deg, rgba(91,106,245,0.16) 0%, rgba(14,19,42,0.92) 62%);border:1px solid rgba(255,255,255,0.08);border-radius:24px;box-shadow:0 24px 60px rgba(0,0,0,0.38), inset 0 1px 0 rgba(255,255,255,0.05);overflow:hidden;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;">
                  <tr>
                    <td style="padding:28px 28px 18px 28px;">
                      <div style="display:inline-block;padding:7px 12px;border-radius:999px;background:rgba(52,216,99,0.12);border:1px solid rgba(52,216,99,0.24);font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#7ef0a0;">
                        ${eyebrow}
                      </div>

                      <h1 style="margin:18px 0 10px 0;font-size:32px;line-height:38px;font-weight:700;letter-spacing:-0.03em;color:#f5f7ff;">
                        ${titulo}
                      </h1>

                      <p style="margin:0;font-size:15px;line-height:25px;color:rgba(232,236,248,0.82);">
                        ${descricao}
                      </p>
                    </td>
                  </tr>

                  <tr>
                    <td style="padding:0 28px 24px 28px;">
                      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:separate;border-spacing:0 10px;">
                        <tr>
                          <td style="padding:14px 16px;border-radius:16px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.07);">
                            <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:rgba(160,175,220,0.72);margin-bottom:6px;">Validade</div>
                            <div style="font-size:15px;line-height:22px;font-weight:700;color:#f5f7ff;">${validade}</div>
                          </td>
                          <td width="12" style="font-size:0;line-height:0;">&nbsp;</td>
                          <td style="padding:14px 16px;border-radius:16px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.07);">
                            <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:rgba(160,175,220,0.72);margin-bottom:6px;">Seguranca</div>
                            <div style="font-size:15px;line-height:22px;font-weight:700;color:#f5f7ff;">Apenas 1 clique para concluir</div>
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>

                  <tr>
                    <td style="padding:0 28px 18px 28px;">
                      <a href="${ctaLink}" style="display:inline-block;padding:15px 22px;border-radius:14px;background:linear-gradient(135deg, #6f7cff 0%, #5b6af5 100%);color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;box-shadow:0 12px 30px rgba(91,106,245,0.35);">
                        ${ctaLabel}
                      </a>
                    </td>
                  </tr>

                  <tr>
                    <td style="padding:0 28px 28px 28px;">
                      <div style="padding:16px 18px;border-radius:16px;background:rgba(8,12,30,0.55);border:1px solid rgba(255,255,255,0.07);">
                        <p style="margin:0 0 10px 0;font-size:13px;line-height:22px;color:rgba(232,236,248,0.84);">
                          Se o botao nao funcionar, copie e cole este link no navegador:
                        </p>
                        <p style="margin:0;word-break:break-word;font-family:'Space Mono','SFMono-Regular',Consolas,monospace;font-size:12px;line-height:20px;color:#8b97f8;">
                          <a href="${ctaLink}" style="color:#8b97f8;text-decoration:none;">${ctaLink}</a>
                        </p>
                      </div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <tr>
              <td style="padding:18px 8px 0 8px;text-align:center;">
                <p style="margin:0;font-size:12px;line-height:20px;color:rgba(160,175,220,0.82);">
                  ${aviso}
                </p>
                <p style="margin:10px 0 0 0;font-size:11px;line-height:18px;color:rgba(160,175,220,0.6);">
                  Este e-mail foi enviado por zelador.me.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

async function enviarEmail({ to, subject, text, html }) {
  if (!transporter) {
    console.warn(`[email] SMTP nao configurado. E-mail para ${to} (${subject}) nao enviado.`);
    return false;
  }
  await transporter.sendMail({
    from: remetente(),
    to,
    subject,
    text,
    html
  });
  return true;
}

function obterFrontendUrl() {
  const frontendUrl = process.env.FRONTEND_URL?.trim();
  if (!frontendUrl) {
    throw new Error('FRONTEND_URL nao foi configurada para montar os links de e-mail.');
  }

  return frontendUrl.replace(/\/+$/, '');
}

async function enviarVerificacao(dest, token) {
  const link = `${obterFrontendUrl()}/auth.html?verificar=${token}`;
  const html = criarTemplateEmail({
    preheader: 'Confirme seu e-mail para ativar sua conta no zelador.me.',
    eyebrow: 'Confirmacao de conta',
    titulo: 'Ative seu acesso',
    descricao: 'Seu cadastro esta quase pronto. Confirme seu e-mail para liberar o acesso ao painel e comecar a monitorar seus servicos com o visual do zelador.me.',
    ctaLabel: 'Confirmar e-mail',
    ctaLink: link,
    validade: 'Link valido por 24 horas',
    aviso: 'Se voce nao criou uma conta, pode ignorar esta mensagem com tranquilidade.'
  });

  await enviarEmail({
    to: dest,
    subject: 'Confirme seu e-mail - zelador.me',
    text: `Confirme seu cadastro (valido por 24 horas):\n\n${link}\n\nSe voce nao criou uma conta, ignore este e-mail.`,
    html
  });
}

async function enviarRedefinicao(dest, token, uid) {
  const link = `${obterFrontendUrl()}/redefinir.html?token=${token}&uid=${uid}`;
  const html = criarTemplateEmail({
    preheader: 'Recebemos um pedido para redefinir sua senha no zelador.me.',
    eyebrow: 'Redefinicao de senha',
    titulo: 'Troque sua senha com seguranca',
    descricao: 'Recebemos uma solicitacao para redefinir a senha da sua conta. Use o botao abaixo para continuar o processo de forma rapida e segura.',
    ctaLabel: 'Redefinir senha',
    ctaLink: link,
    validade: 'Link valido por 30 minutos',
    aviso: 'Se voce nao pediu a redefinicao, basta ignorar este e-mail. Sua senha atual continuara a mesma.'
  });

  await enviarEmail({
    to: dest,
    subject: 'Redefinicao de senha - zelador.me',
    text: `Redefina sua senha (valido por 30 minutos):\n\n${link}\n\nSe voce nao pediu a redefinicao, ignore este e-mail.`,
    html
  });
}

module.exports = { enviarVerificacao, enviarRedefinicao, smtpConfigurado };
