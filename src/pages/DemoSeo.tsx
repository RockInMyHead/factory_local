import { Link } from "react-router-dom";
export default function DemoSeo() {
  return (
    <main>
      <h1>Демо склада Open Factory</h1>
      <p>
        Откройте демонстрационный склад без регистрации: 2D/3D-карта, стеллажи,
        товары, поиск и QR-коды. Интерактивная карта загружается в браузере.
      </p>
      <Link to="/login?tab=register&from=demo">
        Попробовать на своём складе
      </Link>
      <p>14 дней бесплатно, без карты</p>
    </main>
  );
}
