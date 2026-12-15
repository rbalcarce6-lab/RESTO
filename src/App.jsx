import {Routes,Route,Link,useParams} from 'react-router-dom';
import Customer from './Customer.jsx';
import Staff from './Staff.jsx';
import Register from './Register.jsx';
const Home=()=><div className="home"><div className="home-card">
 <span className="overline">Pedidos QR</span>
 <h1>Tu mesa, tu pedido.</h1>
 <p className="mu">Escaneá el QR de tu mesa para ver el menú y pedir.</p>
 <div className="home-actions">
  <Link className="home-cta" to="/registro">Registrar mi restaurante</Link>
  <Link className="home-cta alt" to="/staff">Soy del personal del restaurante</Link>
 </div>
 <p className="mu home-note">¿Tenés un restaurante? Creá tu cuenta, armá tu carta y gestioná mesas, cocina y caja desde el panel.</p>
</div></div>;
const CustomerRoute=()=>{
 const {slug,table}=useParams();
 return <Customer key={`${slug}:${table}`}/>;
};
export default function App(){
 return <Routes>
  <Route path="/" element={<Home/>}/>
  <Route path="/registro" element={<Register/>}/>
  <Route path="/crear-cuenta" element={<Register/>}/>
  <Route path="/m/:slug/:table" element={<CustomerRoute/>}/>
  <Route path="/staff" element={<Staff/>}/>
  <Route path="*" element={<Home/>}/>
 </Routes>;
}
