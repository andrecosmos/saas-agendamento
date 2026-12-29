import { NavLink, useParams } from 'react-router-dom';
import styles from './AdminNavigation.module.css';

const menuItems = [
    {
        label: 'Agenda',
        mobileLabel: 'Agenda',
        path: '/admin',
        icon: '📊',
        end: true
    },
    {
        label: 'Serviços',
        mobileLabel: 'Serviços',
        path: '/admin/servicos/novo',
        icon: '🛠️'
    },
    {
        label: 'Profissionais',
        mobileLabel: 'Equipe',
        path: '/admin/profissionais/novo',
        icon: '👥'
    },
    {
        label: 'Clientes',
        mobileLabel: 'Clientes',
        path: '/admin/clientes/novo',
        icon: '👤'
    },
    {
        label: 'Novo agendamento',
        mobileLabel: 'Novo',
        path: '/admin/agendamentos/novo',
        icon: '➕'
    }
];

export default function AdminNavigation({ placement }) {
    const { companySlug } = useParams();

    return (
        <nav
            className={`${styles.navMenu} ${styles[placement]}`}
            aria-label="Navegação administrativa"
        >
            {menuItems.map((item) => (
                <NavLink
                    key={item.path}
                    to={`/${companySlug}${item.path}`}
                    end={item.end}
                    className={({ isActive }) =>
                        `${styles.navLink} ${isActive ? styles.linkActive : styles.linkInactive}`
                    }
                >
                    <span className={styles.navIcon} aria-hidden="true">{item.icon}</span>
                    <span className={styles.desktopLabel}>{item.label}</span>
                    <span className={styles.mobileLabel}>{item.mobileLabel}</span>
                </NavLink>
            ))}
        </nav>
    );
}
