select * 
from portal_user
where 1=1
and PUSR_RUT in ('{rut del formulario del front}');
--and PUSR_DIGITAL_BIRTH = 1
;