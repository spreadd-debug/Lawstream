import { useNavigate } from 'react-router-dom';
import { useAppContext } from '../lib/AppContext';
import { Consultas } from '../components/Consultas';

export const ConsultasPage = () => {
  const navigate = useNavigate();
  const {
    consultations, profiles, handleUpdateConsultation, handleCreateConsultation, setPrefilledMatter,
    clients, handleLinkConsultationPerson, handleAcceptConsultation, handleUpdateClient,
  } = useAppContext();

  return (
    <Consultas
      consultations={consultations}
      profiles={profiles}
      onConvertToMatter={(data) => {
        setPrefilledMatter(data);
        navigate('/asuntos/nuevo');
      }}
      onUpdateConsultation={handleUpdateConsultation}
      onCreateConsultation={handleCreateConsultation}
      clients={clients}
      onLinkPerson={handleLinkConsultationPerson}
      onAcceptConsultation={handleAcceptConsultation}
      onUpdatePerson={(id, changes) => handleUpdateClient(id, changes, { throwOnError: true })}
      onOpenMatter={(id) => navigate(`/asuntos/${id}`)}
    />
  );
};
