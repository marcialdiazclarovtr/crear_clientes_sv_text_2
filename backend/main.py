from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
import requests
import os
import oracledb
from dotenv import load_dotenv
import re

load_dotenv()

oracledb.init_oracle_client(lib_dir=os.getenv("ORACLE_CLIENT_LIB_DIR"))

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

WSDL_URL = "http://osbpublictest.clarochile.cl:80/SSO-AMX-SBLookUpService/ProxyServices/LookUpProxyService"
ADD_URL = "http://osbpublictest.clarochile.cl:80/SSO-AMX-SBAddService/ProxyServices/AddProxyService"

# Conexión a Oracle
DB_HOST = os.getenv("DB_HOST")
DB_PORT = os.getenv("DB_PORT")
DB_SID = os.getenv("DB_SID")
DB_USER = os.getenv("DB_USER")
DB_PASSWORD = os.getenv("DB_PASSWORD")

def get_oracle_connection():
    dsn = oracledb.makedsn(DB_HOST, DB_PORT, sid=DB_SID)
    return oracledb.connect(user=DB_USER, password=DB_PASSWORD, dsn=dsn)

# Crear o Actualizar el cliente en Base de Datos de Sucursal Virtual
def procesar_portal_user(rut, email=None, password=None):
    logs = []

    def log(msg):
        from datetime import datetime
        timestamp = datetime.now().strftime("%H:%M:%S")
        line = f"[{timestamp}] {msg}"
        print(line)
        logs.append(line)

    try:
        conn = get_oracle_connection()
        cursor = conn.cursor()
    except Exception as e:
        log("\n===== ERROR DE CONEXIÓN A ORACLE =====")
        log(str(e))
        return {"success": False, "error": str(e), "logs": logs}

    try:
        log("\n===== VERIFICANDO EXISTENCIA EN PORTAL_USER =====")
        cursor.execute(
            "SELECT COUNT(*) FROM portal_user WHERE 1=1 and PUSR_RUT in (:rut)",
            {"rut": rut}
        )
        existe = cursor.fetchone()[0] > 0
        log(f"Existe en portal_user: {existe}")

        if not existe:
                log("Cliente no existe en portal_user, ejecutando CREATE_OR_UPDATE_USER")
                cursor.execute(
                    """
                    DECLARE
                        var_P_USER_RUT   VARCHAR2 (20);
                    BEGIN
                        var_P_USER_RUT := :rut;
                        SUCVIRUSERS.CREATE_OR_UPDATE_USER (P_USER_RUT => var_P_USER_RUT);
                        COMMIT;
                    END;
                    """,
                    {"rut": rut}
                )
                conn.commit()
                log("Resultado CREATE_OR_UPDATE_USER: commit ejecutado exitosamente")   # 👈 nuevo

        if email and password:
            log("Actualizando email y contraseña en portal_user")
            cursor.execute(
                """
                UPDATE portal_user
                SET PUSR_PASSWORD = :password, PUSR_EMAIL = :email
                WHERE PUSR_RUT = :rut
                """,
                {"password": password, "email": email, "rut": rut}
            )
            filas_actualizadas = cursor.rowcount
            log(f"Resultado UPDATE: {filas_actualizadas} fila(s) actualizada(s)")
            conn.commit()
            log("Email y contraseña actualizados en portal_user")

        log("Consultando rut, email y contraseña actuales en portal_user")
        cursor.execute(
            "SELECT PUSR_RUT, PUSR_EMAIL, PUSR_PASSWORD FROM portal_user WHERE PUSR_RUT = :rut",
            {"rut": rut}
        )
        row = cursor.fetchone()
        db_rut = row[0] if row else None
        db_email = row[1] if row else None
        db_password = row[2] if row else None

        log(f"RUT en BD: {db_rut}")
        log(f"Email en BD: {db_email}")

        return {
            "success": True,
            "rut": db_rut,
            "email": db_email,
            "password": db_password,
            "logs": logs
        }

    except Exception as e:
        log("\n===== ERROR EN PORTAL_USER =====")
        log(str(e))
        return {"success": False, "error": str(e), "logs": logs}
    finally:
        cursor.close()
        conn.close()

# Endpoint para buscar cliente en sso México
@app.post("/api/clientes/buscar")
def buscar_cliente_sso(body: dict):
    logs = []

    def log(msg):
        from datetime import datetime
        timestamp = datetime.now().strftime("%H:%M:%S")
        line = f"[{timestamp}] {msg}"
        print(line)
        logs.append(line)
        
    rut = body.get("rut")

    log("\n================ NUEVA PETICIÓN ================")
    log(f"RUT recibido: {rut}")

    # Quitar puntos, espacios y dejar en mayúscula el DV
    rut = rut.replace(".", "").replace(" ", "").upper()

    log(f"RUT original: {body.get('rut')}")
    log(f"RUT normalizado: {rut}")

    if not rut:
        return {"success": False, "error": "RUT requerido", "logs": logs}

    soap_body = f"""<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:look="http://lookup.sso.schema.amx.com">
                <soapenv:Header/>
                <soapenv:Body>
                    <look:LookupRequest>
                        <look:userId>{rut}</look:userId>
                    </look:LookupRequest>
                </soapenv:Body>
                </soapenv:Envelope>"""

    headers = {
        'Content-Type': 'text/xml; charset=utf-8',
    }

    log("\n===== XML ENVIADO =====")
    log(soap_body)

    log("\n===== HEADERS ENVIADOS =====")
    log(headers)

    try:
        response = requests.post(
            WSDL_URL,
            data=soap_body,
            headers=headers,
            timeout=30,
            verify=False
        )

        log("\n===== STATUS CODE =====")
        log(response.status_code)

        log("\n===== HEADERS RECIBIDOS =====")
        log(response.headers)

        log("\n===== XML RECIBIDO =====")
        log(response.text)

        log("================================================\n")

        # Verificar si el usuario fue encontrado
        if "User Not Found" in response.text:
            return {
                "success": True,
                "encontrado": False,
                "mensaje": "El cliente no existe, se agregará en el SSO de México", 
                "logs": logs
            }
        else:
            nombre_match = re.search(r"<ns2:UserFamilyName>(.*?)</ns2:UserFamilyName>", response.text)
            apellido_match = re.search(r"<ns2:UserGivenName>(.*?)</ns2:UserGivenName>", response.text)
            email_match = re.search(r"<ns2:EmailOne>(.*?)</ns2:EmailOne>", response.text)
            telefono_match = re.search(r"<ns2:PhoneNumberOne>(.*?)</ns2:PhoneNumberOne>", response.text)
            password_match = re.search(r"<ns2:Password>(.*?)</ns2:Password>", response.text)

            sso_nombre = nombre_match.group(1) if nombre_match else None
            sso_apellido = apellido_match.group(1) if apellido_match else None
            sso_email = email_match.group(1) if email_match else None
            sso_telefono = telefono_match.group(1) if telefono_match else None
            sso_password = password_match.group(1) if password_match else None

            log(f"Nombre extraído del SSO: {sso_nombre}")
            log(f"Apellido extraído del SSO: {sso_apellido}")
            log(f"Email extraído del SSO: {sso_email}")
            log(f"Teléfono extraído del SSO: {sso_telefono}")
            log(f"Password extraído del SSO (encriptado): {sso_password}")

            resultado_db = procesar_portal_user(rut)
            logs.extend(resultado_db.get("logs", []))

            return {
                "success": True,
                "encontrado": True,
                "mensaje": "Cliente encontrado en SSO México",
                "sso_nombre": sso_nombre,
                "sso_apellido": sso_apellido,
                "sso_email": sso_email,
                "sso_telefono": sso_telefono,
                "sso_password_encriptado": sso_password,
                "db_rut": resultado_db.get("rut"),
                "logs": logs
            }

    except Exception as e:
        log("\n===== ERROR =====")
        log(str(e))
        log("==============================================\n")

        return {
            "success": False,
            "error": str(e), 
            "logs": logs
        }

# Endpoint para agregar clientes al SSO México
@app.post("/api/clientes/agregar")
def agregar_cliente_sso(body: dict):
    logs = []

    def log(msg):
        from datetime import datetime
        timestamp = datetime.now().strftime("%H:%M:%S")
        line = f"[{timestamp}] {msg}"
        print(line)
        logs.append(line)

    rut = body.get("rut", "")
    nombre = body.get("nombre", "")
    apellido = body.get("apellido", "")
    email = body.get("email", "")
    telefono = body.get("telefono", "")
    password = body.get("password", "")

    log("\n================ NUEVA PETICIÓN (AGREGAR SSO) ================")
    log(f"RUT recibido: {rut}")

    # Normalizar RUT igual que en la búsqueda
    rut_normalizado = rut.replace(".", "").replace(" ", "").upper()
    login_name = rut_normalizado
    user_formatted_name = rut_normalizado.replace("-", "")

    log(f"LoginName: {login_name}")
    log(f"UserFormattedName: {user_formatted_name}")

    if not rut_normalizado:
        return {"success": False, "error": "RUT requerido", "logs": logs}

    soap_body = f"""<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:add="http://add.sso.schema.amx.com">
   <soapenv:Header/>
   <soapenv:Body>
      <add:AddRequest>
         <add:Source>MiClaroChile</add:Source>
         <add:User>
            <add:LoginName>{login_name}</add:LoginName>
            <add:UserFormattedName>{user_formatted_name}</add:UserFormattedName>
            <add:UserFamilyName>{nombre}</add:UserFamilyName>
            <add:UserGivenName>{apellido}</add:UserGivenName>
            <add:EmailOne>{email}</add:EmailOne>
            <add:PhoneNumberOne>{telefono}</add:PhoneNumberOne>
            <add:Password>{password}</add:Password>
         </add:User>
         <add:Parameters>
            <add:Key>Version</add:Key>
            <add:Value>Legacy</add:Value>
            <add:Type>java.lang.String</add:Type>
         </add:Parameters>
      </add:AddRequest>
   </soapenv:Body>
</soapenv:Envelope>"""

    headers = {
        'Content-Type': 'text/xml; charset=utf-8',
    }

    log("\n===== XML ENVIADO =====")
    log(soap_body)

    try:
        response = requests.post(
            ADD_URL,
            data=soap_body,
            headers=headers,
            timeout=30,
            verify=False
        )

        log("\n===== STATUS CODE =====")
        log(response.status_code)

        log("\n===== XML RECIBIDO =====")
        log(response.text)

        log("================================================\n")

        if response.status_code == 200 and "<ns2:Description>SUCCESS</ns2:Description>" in response.text:
            resultado_db = procesar_portal_user(rut_normalizado, email, password)
            logs.extend(resultado_db.get("logs", []))

            return {
                "success": True,
                "mensaje": "Cliente agregado exitosamente al SSO de México",
                "db_rut": resultado_db.get("rut"),
                "db_email": resultado_db.get("email"),
                "db_password": resultado_db.get("password"),
                "logs": logs
            }
        else:
            return {
                "success": False,
                "error": "Error al intentar agregar al cliente al SSO de México",
                "logs": logs
            }

    except Exception as e:
        log("\n===== ERROR =====")
        log(str(e))
        log("==============================================\n")

        return {
            "success": False,
            "error": str(e),
            "logs": logs
        }

@app.post("/api/clientes/actualizar-password")
def actualizar_password_portal_user(body: dict):
    rut = body.get("rut", "")
    email = body.get("email", "")
    password = body.get("password", "")

    rut_normalizado = rut.replace(".", "").replace(" ", "").upper()

    resultado_db = procesar_portal_user(rut_normalizado, email, password)

    if not resultado_db.get("success"):
        return {
            "success": False,
            "error": resultado_db.get("error", "Error al actualizar la contraseña"),
            "logs": resultado_db.get("logs", [])
        }

    return {
        "success": True,
        "mensaje": "Contraseña actualizada exitosamente en Sucursal Virtual",
        "db_rut": resultado_db.get("rut"),
        "db_email": resultado_db.get("email"),
        "db_password": resultado_db.get("password"),
        "logs": resultado_db.get("logs", [])
    }
    
if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8046)