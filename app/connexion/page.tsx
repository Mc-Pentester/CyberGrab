import Link from "next/link";
import { LoginForm } from "../components/login-form";

export const metadata = {
  title: "Connexion — CyberGrab",
  description: "Accédez à l’espace professionnel de votre commerce.",
};

export default function LoginPage() {
  return (
    <main className="auth-page">
      <header className="auth-page__header">
        <Link className="brand" href="/" aria-label="CyberGrab, accueil">Cyber<span>Grab</span></Link>
        <span className="auth-page__secure">Accès sécurisé</span>
      </header>
      <div className="auth-page__layout">
        <section className="auth-page__aside">
          <p className="eyebrow">CyberGrab</p>
          <h1>Votre activité, au même endroit.</h1>
          <p>Retrouvez les outils de gestion adaptés à votre commerce dans un espace professionnel unique.</p>
        </section>
        <LoginForm />
      </div>
      <footer className="auth-page__footer">CyberGrab · Plateforme de gestion commerciale modulaire</footer>
    </main>
  );
}
