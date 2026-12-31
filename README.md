# FacturaEscudo — Plataforma Nacional de Energía y Telefonía (España)

Aplicación web integral para auditar facturas de **luz (2.0TD / 3.0TD)**, **gas (RL.1–RL.3)** y **fibra/móvil**, comparar tarifas reales a 12 meses en toda España (Península, Baleares, Canarias, Ceuta y Melilla), ofrecer **pre-contabilización B2B** y gestionar **expedientes, colaboradores y liquidaciones** junto con un partner de tramitación.

## Módulos principales

1. **Portada dual 50/50 (`HomeView`)**: Entrada diferenciada para **Hogares** y **Empresas + Contabilización**, tarjeta *Antes vs Después*, mini-comparador rápido de 3 clics por código postal, semáforo PVPC 24h y bloque *Protocolo Cero Acoso Comercial*.
2. **Auditor Forense Zero-Gate (`AuditorView`)**:
   - Lectura local de **códigos QR oficiales CNMC** en navegador (`jsQR`) o pegando la URL.
   - Subida de **PDF real** (`pdf-parse`) para extraer CUPS, potencias, consumos, Bono Social, servicios «vampiro» y energía reactiva.
   - Diagnóstico inmediato antes de pedir contacto + enlace directo a WhatsApp + registro con consentimientos RGPD granulares y volcado al módulo contable B2B.
3. **Super-Comparador Nacional (`ComparatorView`)**:
   - Catálogo de 29 tarifas incluyendo referencias oficiales sin comisión (**PVPC, TUR Gas, DIGI, O2**).
   - Cálculo fiscal automático por CP (**IVA**, **IGIC** en Canarias e **IPSI** en Ceuta/Melilla).
   - Coste real acumulado a 12 meses en telefonía, etiquetas de red mayorista, ofertas *Anti-Operador* y simulador **Pack Convergente vs Combo Libre**.
4. **Calculadoras de Ahorro (`ToolsHubView`)**: Potencia Óptima (tramos de 0,1 kW en 2.0TD), Comprobador orientativo de Bono Social y Calculadora de Amortización/Penalización de Permanencia.
5. **Portal B2B «Suministros Pre-Contabilizados» (`B2BAccountingView`)**: Clasificación por sede y cuenta PGC (`628.0 Electricidad`, `628.1 Gas`, `629.4 Telecomunicaciones`), desglose de base imponible/IEE/IVA-IGIC-IPSI y exportación CSV compatible con Excel España y ERPs.
6. **Red de Colaboradores y Referidos (`CollaboratorsView`)**: Simulador de comisiones para fincas/gestorías/inmobiliarias, alta de códigos rastreables (`?ref=CODIGO`) y atribución automática en solicitudes.
7. **Panel Partner (`PartnerBackofficeView`)**:
   - Cartera de expedientes con reparto configurable (por defecto 70/30), reserva anti-decomisión (*clawback*) y **Radar Guardián Mes 11**.
   - **Conciliador Automático de Liquidaciones CSV** para cruzar liquidaciones mensuales del partner contra la cartera.
   - **Editor de Catálogo de Tarifas en Vivo**.

## Personalización rápida de marca

Todo el nombre comercial, dominio, WhatsApp, email, dirección fiscal y parámetros de reparto por defecto están centralizados en:

- [`src/config/brand.ts`](src/config/brand.ts)

## Desarrollo y producción

```bash
# Instalar dependencias
bun install

# Desarrollo frontend (Vite) + backend API (Express)
PORT=8080 node server.js
bun run dev

# Compilación de producción
bun run build
PORT=8080 node server.js
```

## Despliegue en Vercel

El proyecto incluye `vercel.json` y `api/index.js` para ejecutarse sobre Vite (frontend estático en `dist/`) y Vercel Functions (Node.js / Fluid Compute para `/api/*`). En entorno serverless, el almacenamiento JSON efímero de demostración utiliza `/tmp/factura-escudo-data`; para persistencia multi-instancia en producción se recomienda conectar una base de datos gestionada (por ejemplo Neon Postgres o Supabase).

## Aviso

Los datos de tarifas, precios PVPC y comisiones incluidos de serie son valores orientativos de referencia que pueden editarse en vivo desde el **Panel Partner → Editor de Tarifas**.
