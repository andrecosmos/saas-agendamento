import { useEffect, useState } from 'react';
import { useParams, Outlet, useNavigate } from 'react-router-dom';

import { appointmentService } from '../../services/appointmentService';
import { useAuth } from '../../contexts/AuthContext';
import AdminNavigation from '../../components/admin/AdminNavigation';

import styles from './AdminLayout.module.css';

export default function AdminLayout() {

    const { companySlug } = useParams();

    const navigate = useNavigate();

    const { user, logout } = useAuth();

    const [company, setCompany] = useState(null);

    const [loadedCompanySlug, setLoadedCompanySlug] = useState(null);

    const [error, setError] = useState('');

    /*
     * =========================================================
     * CARREGA EMPRESA E VALIDA SEGURANÇA (MULTITENANCY)
     * =========================================================
     */

    useEffect(() => {
        let isCurrentRequest = true;

        async function loadCompany() {
            try {
                const response = await appointmentService.getCompanyBySlug(companySlug);
                const fetchedCompany = response?.company || response?.data?.company || response?.data || response;

                if (!isCurrentRequest) return;

                if (!fetchedCompany) {
                    setError('Empresa não encontrada.');
                    setLoadedCompanySlug(companySlug);
                    return;
                }

                if (user?.companyId && fetchedCompany._id && user.companyId !== fetchedCompany._id) {
                    logout();
                    navigate(`/${companySlug}/login`, { replace: true });
                    return;
                }

                setCompany(fetchedCompany);
                setError('');
                setLoadedCompanySlug(companySlug);
            } catch (err) {
                if (isCurrentRequest) {
                    setError(err.message || 'Empresa não encontrada.');
                    setLoadedCompanySlug(companySlug);
                }
            }
        }

        if (companySlug) loadCompany();

        return () => {
            isCurrentRequest = false;
        };
    }, [companySlug, user, navigate, logout]);

    const loading = loadedCompanySlug !== companySlug;
    /*
     * =========================================================
     * LOADING
     * =========================================================
     */

    if (loading) {

        return (
            <div className={styles.centerScreen}>
                Carregando painel...
            </div>
        );

    }


    /*
     * =========================================================
     * ERRO
     * =========================================================
     */

    if (error) {

        return (
            <div
                className={`${styles.centerScreen} ${styles.errorText}`}
            >
                ⚠️ {error}
            </div>
        );

    }


    /*
     * =========================================================
     * LAYOUT
     * =========================================================
     */

    return (

        <div className={styles.layoutContainer}>
            <header className={styles.header}>
                <div className={styles.brand}>
                    <strong className={styles.companyName}>{company?.name || 'Painel'}</strong>
                    <span className={styles.badge}>Painel Admin</span>
                </div>

                <div className={styles.desktopNavigation}>
                    <AdminNavigation placement="desktop" />
                </div>

                <div className={styles.sessionActions}>
                    <span className={styles.sessionName} title={user?.name || user?.email}>
                        {user?.name || user?.email || 'Administrador'}
                    </span>
                    <button
                        type="button"
                        className={styles.logoutButton}
                        onClick={() => {
                            logout();
                            navigate(`/${companySlug}/login`);
                        }}
                    >
                        Sair
                    </button>
                </div>
            </header>


            {/* =================================================
                CONTEÚDO
            ================================================= */}

            <main className={styles.mainContent}>

                <Outlet context={{ company, updateCompany: setCompany }} />

            </main>

            <AdminNavigation placement="mobile" />
        </div>

    );
}
