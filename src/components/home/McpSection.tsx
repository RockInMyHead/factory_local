import { ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import './McpSection.css';

const agents = [
  { name: 'ChatGPT', logo: '/mcp-logos/chatgpt.svg' },
  { name: 'Claude', logo: '/mcp-logos/claude.svg' },
  { name: 'OpenClaw', logo: '/mcp-logos/openclaw.svg' },
  { name: 'Hermes', logo: '/mcp-logos/hermes.svg' },
];

export function McpSection() {
  return <section id="mcp" className="home-mcp" aria-labelledby="home-mcp-title">
    <div className="home-mcp__copy">
      <h2 id="home-mcp-title">Ваш склад —<br/><span>в контексте вашего AI</span></h2>
      <p>Не переносите данные вручную. MCP-сервер Open Factory даёт вашему агенту доступ к поиску товаров, остаткам и планировке склада — в привычном диалоге.</p>
      <div className="home-mcp__clients" aria-label="Агенты для подключения">{agents.map(agent => <span key={agent.name} title={agent.name}><img src={agent.logo} alt={agent.name} width={40} height={40}/></span>)}</div>
      <Link to="/ai-connections" className="home-mcp__cta">Подключить своего агента <ArrowUpRight size={19}/></Link>
    </div>
  </section>;
}
