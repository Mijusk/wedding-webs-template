# Cuánto cuesta al mes

Precios comprobados el 24 de octubre de 2026 en las webs de cada servicio (en dólares; al cambio, algo menos en euros). Pueden cambiar: revísalos antes de contratar.

## Para probar (lo de mañana): 0 €

| Servicio | Plan | Coste | Por qué basta |
| --- | --- | --- | --- |
| Supabase (staging) | Free | 0 $ | 500 MB de base de datos y 1 GB de fotos. Se pausa tras una semana sin uso (se reactiva con un botón). |
| Vercel | El que tienes | 0 $ | Para probar vale. |

## Para vender de verdad: unos 45 $/mes + dominio

| Servicio | Plan | Coste al mes | Qué incluye y por qué |
| --- | --- | --- | --- |
| Supabase (producción) | Pro | 25 $ | Nunca se pausa, copias de seguridad diarias de 7 días, 8 GB de base de datos y 100 GB de fotos. El staging puede seguir en Free. |
| Vercel | Pro | 20 $ | **El plan gratis (Hobby) no permite uso comercial.** En cuanto cobras a una pareja, toca Pro. |
| Resend (emails) | Free | 0 $ | 3.000 emails al mes, como mucho 100 al día. De sobra al principio. El siguiente plan son 20 $/mes. |
| Cloudflare R2 (fotos de invitados) | Pago por uso | 0 $ al principio | 10 GB gratis; después, 0,0185 $ por GB al mes (precio desde el 1 de enero de 2027; hasta entonces, 0,015 $). Descargar no cuesta. Una boda llena (50 GB) son unos 0,93 $ al mes: 11 $ en los 12 meses que se guarda, de los 29 € del extra. Ver [ALBUM.md](ALBUM.md). |
| Dominio | — | ~1 € | Unos 10-15 € al año un `.es` o `.com`. |
| **Total** | | **~45 $** | Unos 42 € al mes. |

## Stripe: una comisión por cada pago, sin cuota mensual

Tarjetas europeas normales: **1,5 % + 0,25 €** por pago. Tarjetas «premium» europeas: 1,9 % + 0,25 €. Tarjetas de fuera de Europa: 3,25 % + 0,25 €. Si devuelves un pago, Stripe no te devuelve su comisión.

| Tarifa | Comisión (tarjeta europea normal) | Te queda |
| --- | --- | --- |
| Tal cual · 79 € | 1,44 € | 77,56 € |
| Con cambios · 139 € | 2,34 € | 136,66 € |
| A medida · 249 € | 3,99 € | 245,01 € |

Bizum por Stripe: Stripe no publica su precio en la guía que he podido consultar; míralo en tu panel de Stripe al activarlo. La comisión de Stripe es un gasto del negocio: va en sus facturas, no en las tuyas.

Datos de [Quipu (actualizado en enero de 2026)](https://getquipu.com/blog/comisiones-stripe/); confírmalos en stripe.com/es/pricing. Sobre Bizum: [guía de Stripe (junio de 2026)](https://stripe.com/es/resources/more/bizum-for-buisinesses-spain).

## Más adelante

| Servicio | Cuándo | Coste |
| --- | --- | --- |
| Proveedor de facturación con Verifactu | Antes de que sea obligatorio (2027, o 2028 si se confirma el retraso) | De 0 a 15 € al mes según el que elijas. Ver [FACTURACION.md](FACTURACION.md). |
| Supabase: recuperación a cualquier minuto (PITR) | Si algún día hace falta | 100 $/mes. Con las copias diarias del plan Pro es suficiente para empezar. |
| Sentry (avisos de errores) | Cuando haya clientes | Tiene plan gratis. |

## Fuentes

- [Precios de Supabase](https://supabase.com/pricing)
- [Precios de Resend](https://resend.com/pricing)
- [Vercel: el plan Hobby no permite uso comercial; Pro a 20 $ por usuario](https://makerkit.dev/blog/saas/vercel-cost) (datos de mayo de 2026; confírmalo en vercel.com/pricing)
