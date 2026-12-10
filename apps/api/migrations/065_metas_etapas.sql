-- 065: Metas por etapas (visitadores y PVC), según el Excel "Metas FZ MA 2.0".
-- Cada visitador o PVC tiene sus médicos de aporte, su paquete salarial y la etapa en la que está.
-- El paquete salarial solo lo ven la administración y la gerencia. Los cambios quedan en la auditoría.
-- Las reglas para todos (RD$ por médico de cada etapa, factor del punto de equilibrio, % de nómina y medicamentos)
-- se guardan en configuracion (clave metas_etapas). Aditiva: no cambia nada existente.
CREATE TABLE IF NOT EXISTS metas_representante (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  representante_id   uuid NOT NULL UNIQUE REFERENCES users(id),
  medicos_aporte     integer NOT NULL DEFAULT 0 CHECK (medicos_aporte >= 0),
  paquete_salarial   numeric(14,2) NOT NULL DEFAULT 0 CHECK (paquete_salarial >= 0),
  etapa              integer NOT NULL DEFAULT 1 CHECK (etapa BETWEEN 1 AND 3),
  actualizado_por    uuid REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz
);

-- Para revertir (manual, solo con autorización):
-- DROP TABLE IF EXISTS metas_representante;
