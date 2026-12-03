# Despliegue en Oracle Cloud (OCI)

## 1. Crear la VM
- Compute → Instances → Create. Imagen **Oracle Linux 8/9** (usuario SSH `opc`) o Ubuntu 24.04 (usuario `ubuntu`), forma `VM.Standard.E2.1.Micro` o `VM.Standard.A1.Flex` (1 OCPU, 2–6 GB).
- Asigna IP pública y descarga la llave SSH.
- **Recomendado:** convierte la IP en *Reserved Public IP* (Networking → IP management) para que no cambie si recreas la VM.

## 2. Abrir puertos en la nube
VCN → Subnet → Security List → *Add Ingress Rules*: TCP **80** y **443**, origen `0.0.0.0/0`.
(El firewall del sistema operativo lo abre `install.sh` automáticamente. El puerto 3000 NO se abre: solo Caddy lo usa internamente.)

## 3. Desplegar (desde tu PC con Windows)
```powershell
# Con dominio propio (ver sección 4):
.\deploy\deploy.ps1 -Server opc@IP_PUBLICA -Key C:\ruta\llave.key -Domain juego.tuempresa.com -AdminPassword 'ClaveSegura123'

# Sin dominio: usa IP-con-guiones.sslip.io y genera la clave de admin (se imprime una vez)
.\deploy\deploy.ps1 -Server opc@IP_PUBLICA -Key C:\ruta\llave.key
```
El script empaqueta el proyecto, lo sube por `scp` y ejecuta `deploy/install.sh` en el servidor, que instala Node 24 y Caddy,
crea el servicio `adivina` (systemd) y configura HTTPS. **Repetir el mismo comando actualiza el código** y conserva
dominio, clave y base de datos.

## 4. Dominio
| Opción | Costo | Cómo |
|---|---|---|
| **Subdominio de tu organización** (recomendado) | $0 | Pide a quien administra el DNS un registro **A**: `juego.tuempresa.com → IP pública`. |
| **sslip.io / nip.io** | $0 | Sin registro. `129-146-1-2.sslip.io` resuelve a `129.146.1.2`. Es lo que usa el script si no pasas `-Domain`. |
| **DuckDNS** | $0 | Crea `nombre.duckdns.org` en duckdns.org y apúntalo a la IP. |
| **Comprar un dominio** | ~US$10–15/año (.com) | Cloudflare Registrar, Namecheap, Porkbun… y crea un registro A hacia la IP. |

Caddy obtiene y renueva el certificado HTTPS solo (Let's Encrypt), siempre que el DNS ya apunte a la IP y los puertos 80/443 estén abiertos.
Si cambias de dominio: vuelve a ejecutar `deploy.ps1` con el nuevo `-Domain`.

## 5. Operación
```bash
ssh -i llave.key opc@IP
sudo systemctl status adivina          # estado
sudo journalctl -u adivina -f          # logs en vivo
sudo systemctl restart adivina
sudo nano /etc/adivina.env             # cambiar ADMIN_PASSWORD (luego: sudo systemctl restart adivina)
sudo cp /var/lib/adivina/game.db ~/    # respaldo de la base de datos
```
Antes del evento: entra a `/admin` → **Reiniciar todo** para borrar datos de prueba.

## Alternativa: Docker
```bash
docker build -t adivina .
docker run -d --name adivina --restart always -p 3000:3000 -e ADMIN_PASSWORD=tu_clave -v adivina-data:/data adivina
```
Pon delante un proxy con HTTPS (Caddy/nginx) o un Load Balancer de OCI. Ejecuta **una sola instancia**.
