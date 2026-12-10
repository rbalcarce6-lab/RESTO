import {Routes,Route,Link,useParams} from 'react-router-dom';
import Customer from './Customer.jsx';
import Staff from './Staff.jsx';
const Home=()=><div className="home"><div className="home-card">
 <span className="overline">Pedidos QR</span>
 <h1>Tu mesa, tu pedido.</h1>
 <p className="mu">Escaneá el QR de tu mesa para ver el menú y pedir.</p>
 <Link className="home-cta" to="/staff">Soy del personal del restaurante</Link>
</div></div>;
const CustomerRoute=()=>{
 const {slug,table}=useParams();
 return <Customer key={`${slug}:${table}`}/>;
};
export default function App(){
 return <Routes>
  <Route path="/m/:slug/:table" element={<CustomerRoute/>}/>
  <Route path="/staff" element={<Staff/>}/>
  <Route path="*" element={<Home/>}/>
 </Routes>;
}
