import { useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api';
import ExpenseForm from '../components/ExpenseForm';

// Note de frais déposée par une personne extérieure à l'asso (sans compte Périclès)
export default function NoteDeFraisPublique() {
  const [done, setDone] = useState(null); // { reference, email }

  if (done) {
    return (
      <div className="card auth-card expense-public-card">
        <h1>Note de frais envoyée</h1>
        <div role="status" className="alert alert-success">
          Ta note de frais <strong>{done.reference}</strong> a bien été envoyée au bureau de l’ARECE.
        </div>
        <p>
          Un mail de confirmation part à <strong>{done.email}</strong> avec un lien pour suivre son traitement. Tu recevras aussi un mail à
          chaque étape (vérification, validation, remboursement).
        </p>
        <p className="muted small">Rien reçu d’ici quelques minutes ? Vérifie tes spams.</p>
        <button type="button" className="btn btn-outline" onClick={() => setDone(null)}>
          Déposer une autre note de frais
        </button>
      </div>
    );
  }

  return (
    <div className="card auth-card expense-public-card">
      <h1>Note de frais</h1>
      <p className="muted">
        Tu as avancé des frais pour l’ARECE (Autonomous Racing ECE) ? Envoie ta demande de remboursement avec tes justificatifs : le
        bureau la traite et te tient au courant par mail.
      </p>
      <ExpenseForm external onSubmit={async (body) => setDone((await api.post('/notes-de-frais/public', body)).data)} />
      <p className="auth-switch small">
        Membre de l’asso ? <Link to="/login">Connecte-toi</Link> pour retrouver tes notes de frais dans Périclès.
      </p>
    </div>
  );
}
