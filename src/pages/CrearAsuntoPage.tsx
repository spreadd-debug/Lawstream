import { useNavigate } from 'react-router-dom';
import { useAppContext } from '../lib/AppContext';
import { CrearAsunto } from '../components/CrearAsunto';

export const CrearAsuntoPage = () => {
  const navigate = useNavigate();
  const { prefilledMatter, setPrefilledMatter, handleCreateMatter, handleCreateClient, clients } = useAppContext();

  return (
    <CrearAsunto
      prefilledData={prefilledMatter}
      clients={clients}
      onCreateClient={async (data) => {
        // Devuelve la ficha guardada (id real) para que el asunto quede
        // vinculado a la persona. Si falló, CrearAsunto usa un id temporal
        // y handleCreateMatter no guarda el vínculo.
        const saved = await handleCreateClient({ ...data, etapa: 'Cliente' });
        if (!saved) throw new Error('No se pudo guardar la ficha');
        return saved;
      }}
      onBack={() => {
        setPrefilledMatter(null);
        navigate('/asuntos');
      }}
      onSave={async (data) => {
        await handleCreateMatter(data);
        setPrefilledMatter(null);
        navigate('/asuntos');
      }}
    />
  );
};
