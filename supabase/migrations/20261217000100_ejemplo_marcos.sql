-- La pareja de ejemplo pasa a llamarse Lucía y Marcos (Luis, 17/12/2026): el ejemplo del extra
-- «Dominio propio» que ven las parejas al reservar.
update public.products
   set description = replace(description, 'luciaymartin.es', 'luciaymarcos.es')
 where code = 'dominio-propio' and description like '%luciaymartin.es%';
