import {Routes,Route,Link,useParams} from 'react-router-dom';
import Customer from './Customer.jsx';
import Staff from './Staff.jsx';
const Home=()=><div className="pad">
 <h1>Pedidos QR</h1>
 <p className="mu">Escaneá el QR de tu mesa para ver el menú y pedir.</p>
 <p><Link to="/staff">Soy del personal del restaurante</Link></p>
</div>;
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
